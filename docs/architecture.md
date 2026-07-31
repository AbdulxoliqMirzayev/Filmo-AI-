# Filmo AI — architecture

## 1. What the system does

A user gives us a video of up to five minutes. We return the same video with its
speech translated and re-voiced by AI, timed to the original delivery, with the
original background audio preserved underneath.

Two front doors — a website and a Telegram bot — feed **one** pipeline.

## 2. Service topology

```
                    ┌───────────────────────────┐
   Browser ────────▶│  apps/web  (Vercel)       │
                    │  Next.js App Router       │
                    │  marketing + dashboard    │
                    └────────────┬──────────────┘
                                 │ HTTPS + session cookie
                                 ▼
  Telegram ──webhook──▶ ┌────────────────────────┐
                        │  apps/api  (Railway)   │◀── x-internal-token ──┐
                        │  Fastify REST          │                       │
                        │  auth, validation,     │                       │
                        │  presign, queueing     │                       │
                        └───┬─────────┬──────────┘                       │
                            │         │                                  │
              ┌─────────────┘         └───────────────┐                  │
              ▼                                        ▼                 │
      ┌───────────────┐                        ┌──────────────┐          │
      │  PostgreSQL   │                        │    Redis     │          │
      │  (Railway)    │                        │  (Railway)   │          │
      │  durable      │                        │  queue,      │          │
      │  truth        │                        │  progress,   │          │
      └───────▲───────┘                        │  locks       │          │
              │                                └──────┬───────┘          │
              │                                       │ BullMQ           │
              │                                       ▼                  │
              │                          ┌────────────────────────┐      │
              └──────────────────────────│ apps/worker (Railway)  │      │
                                         │ FFmpeg + AI providers  │      │
                                         └───────────┬────────────┘      │
                                                     │                   │
                                                     ▼                   │
                                         ┌────────────────────────┐      │
                                         │  S3-compatible storage │      │
                                         └────────────────────────┘      │
                                                                         │
                                         ┌────────────────────────┐      │
                                         │ apps/telegram-bot      │──────┘
                                         │ (Railway, grammY)      │
                                         └────────────────────────┘
```

### Why the split

| Concern | Where | Why not elsewhere |
|---|---|---|
| Marketing + dashboard UI | Vercel | Static, global, cheap. |
| FFmpeg, transcription, render | Railway worker | Vercel functions have a hard execution ceiling; a 5-minute video render blows straight past it. |
| REST API | Railway | Needs long-lived connections (SSE) and a warm DB pool. |
| Telegram bot | Railway, own service | Restarts independently; a bot deploy must not interrupt a running dub. |
| Video bytes | S3-compatible storage | Container disks are ephemeral; Postgres is not a filesystem. |

## 3. Repository layout

```
filmo-ai/
├── apps/
│   ├── web/            Next.js 15 App Router — marketing, dashboard, wizard
│   ├── api/            Fastify 5 REST API, OpenAPI, SSE, auth
│   ├── worker/         BullMQ consumer — the dubbing pipeline
│   └── telegram-bot/   grammY bot, 3 languages, DB-backed conversation state
├── packages/
│   ├── shared/         Types, Zod schemas, language + stage registries, errors
│   ├── config/         Env parsing, THE model registry, logger, metrics
│   ├── i18n/           uz/ru/en message catalogues + translator
│   ├── database/       Prisma schema, migrations, seed, row mappers
│   ├── media/          FFmpeg/FFprobe wrappers, storage drivers, workspaces
│   ├── providers/      OpenAI + mock adapters behind one interface
│   └── ui/             Design system: Tailwind preset + React primitives
├── infra/
│   ├── railway/        Per-service Railway configuration
│   └── docker/         Dockerfiles for api / worker / telegram-bot
├── docs/
└── .github/workflows/  CI
```

> `packages/providers` is an addition to the originally sketched layout. AI
> adapters are neither "media" nor "shared types"; giving them their own package
> is what makes swapping a TTS vendor a one-file change.

## 4. The pipeline

```
UPLOADED → VALIDATING → EXTRACTING_AUDIO → TRANSCRIBING → DIARIZING
        → TRANSLATING → GENERATING_VOICES → ALIGNING_AUDIO → MIXING
        → RENDERING_VIDEO → UPLOADING_RESULT → COMPLETED

failure states: FAILED · CANCELLED · EXPIRED
```

| Stage | What actually happens |
|---|---|
| `VALIDATING` | Download from storage, run **ffprobe**. Duration, container, codecs and audio presence are read from the real file — the client's claims are only a hint. Over 5 minutes, no audio track, or undecodable ⇒ rejected here. |
| `EXTRACTING_AUDIO` | FFmpeg → mono 24 kHz PCM WAV. The WAV is uploaded, so a retry never re-decodes. |
| `TRANSCRIBING` | Chunked if over the provider size limit, cut on **silence boundaries** so no chunk ends mid-word. Each chunk carries a time offset. |
| `DIARIZING` | Speaker turns come back with the transcript (one call, not two). Labels are normalised to `SPEAKER_NN` and each gets a voice — the user's wizard choice wins over auto-assignment. |
| `TRANSLATING` | Batched, with neighbouring lines as read-only context, and a **character budget** per segment derived from its time slot. Structured Outputs (strict JSON schema) means malformed output is impossible; a missing segment id fails loudly. |
| `GENERATING_VOICES` | One TTS call per segment at concurrency 4, using the speaker's bound voice — which is why a speaker sounds like one person throughout. |
| `ALIGNING_AUDIO` | Lines placed at their **original** timestamps. Tempo corrected only within 0.75×–1.35× via `atempo` (pitch-preserving). A line may borrow the silent gap before the next speaker. What still does not fit is flagged `overflow` and surfaced to the user. |
| `MIXING` | Dub on top, original audio ducked underneath via `sidechaincompress`. |
| `RENDERING_VIDEO` | Video stream **copied** when its codec is web-safe (h264/hevc/vp9/av1) — lossless and fast. AAC audio, `+faststart`. |
| `UPLOADING_RESULT` | MP4 + poster frame to storage. Only the key is persisted; URLs are signed on demand. |

### Idempotency and restarts

Each stage checks whether its output already exists before doing work:

- extracted audio → `MediaAsset(EXTRACTED_AUDIO)` in storage,
- transcript → `TranscriptSegment` rows,
- translation → `Translation` rows.

So a worker killed mid-render resumes without re-transcribing or re-translating.
A `resumeFrom` on the job payload lets *regenerate* skip straight to
`GENERATING_VOICES`, reusing the existing translation.

Stages after `TRANSLATING` keep their intermediates in a per-job temp workspace
that is deleted on success **and** failure. A crash during those stages replays
them from the last persisted point rather than from zero.

### Cancellation

The API sets a Redis flag and a DB column. The worker checks **both** between
stages and inside long loops — Redis for speed, Postgres so a Redis flush cannot
lose a user's decision. The worker then cleans up and records `CANCELLED`.

### Retries

`classifyRetry()` splits transient (429, 5xx, socket errors, provider faults)
from permanent (`VIDEO_TOO_LONG`, `NO_AUDIO_TRACK`, `UNSUPPORTED_FORMAT`).
Only transient failures are retried, with full-jitter exponential backoff.
Retrying a too-long video three times would just cost money.

## 5. Progress

Progress is **derived, not guessed**. Each stage owns a fixed slice of 0–100
weighted by typical wall-clock cost, and reports 0..1 within its own slice.
Consequences:

- progress is monotonic even when a stage is replayed after a restart;
- 100% is reserved for `COMPLETED` — the last stage caps at 99, so "done" never
  appears while the result is still uploading.

It is written to Postgres (durable — survives refresh) and mirrored to Redis
(fast reads). Web uses SSE with a polling fallback; the bot polls and edits one
throttled status message.

## 6. Provider notes

Model ids live in exactly one place: `packages/config/src/models.ts`, read from
environment variables. Nothing else in the monorepo names a model.

| Task | Env var | Default | Why |
|---|---|---|---|
| Transcription | `OPENAI_TRANSCRIPTION_MODEL` | `gpt-transcribe` | Recommended general file-transcription model. |
| Diarization | `OPENAI_DIARIZATION_MODEL` | `gpt-4o-transcribe-diarize` | Only model returning `diarized_json` with speaker + start/end per turn. Needs `chunking_strategy` for audio over 30 s. |
| Word timestamps | `OPENAI_TIMESTAMP_MODEL` | `whisper-1` | Supports `verbose_json` + `timestamp_granularities: ["word"]`. Reserved for future word-level alignment. |
| Translation | `OPENAI_TRANSLATION_MODEL` | `gpt-5.6` | Responses API + strict Structured Outputs. |
| Speech | `OPENAI_TTS_MODEL` | `gpt-4o-mini-tts` | Steerable via `instructions`; WAV output keeps the chain lossless. |

**Realtime API is deliberately not used.** The MVP processes an uploaded file,
so request-based Audio endpoints are cheaper, retryable and simpler.
`getRealtimeCapability()` exists as the declared seam for a future live module.

### Swapping providers

`packages/providers/src/types.ts` defines three interfaces — `TranscriptionProvider`,
`TranslationProvider`, `SpeechProvider`. `createProviders(env)` picks an
implementation from `PROVIDER_MODE`. Adding ElevenLabs means writing one class
and one factory branch; no pipeline code changes.

### Demo mode

`PROVIDER_MODE=mock` runs deterministic offline adapters. They:

- never touch the network (CI spends no provider credit),
- produce byte-identical output for identical input,
- prefix every transcript line with `[DEMO]`,
- set `demoMode: true` on the project, which the UI renders as an explicit
  "this is not real AI dubbing" banner.

A fake result is never presentable as a real one. That is enforced in code, not
by convention.

## 7. Language capability registry

`packages/shared/src/languages.ts` gives every language three independent
statuses — `transcription`, `tts`, `translation` — each `supported`,
`experimental` or `disabled`.

`checkLanguagePair()` returns the **weakest** status across the pair: one
experimental leg makes the whole job experimental. That status is stored on the
project and rendered everywhere the project appears — the marketing table, the
wizard (before you commit), the Telegram keyboard (a ⚠ on the button), and the
result page.

Uzbek TTS is `experimental` because no provider publishes a quality guarantee
for it. It works; we simply do not pretend otherwise.

## 8. Data model

Fifteen entities. The load-bearing decisions:

- **Ownership**: every `Project` belongs to one `User`; every read path calls
  `assertOwnership`, which throws `NOT_FOUND` (not `FORBIDDEN`) so project ids
  cannot be probed by watching status codes.
- **No URLs stored**: `MediaAsset` holds a random `storageKey`. Signed URLs are
  minted per request and never persisted or logged.
- **Session tokens hashed**: only SHA-256 in `Session.tokenHash`; the raw token
  exists solely in the user's cookie.
- **Consent is a record**, not a boolean flag: `ConsentRecord` rows per project
  per kind, with surface and hashed IP.
- **`UsageRecord.estimatedCostUsd`** is labelled *estimated* everywhere — it
  comes from a local price table, not an invoice.

## 9. Security posture

| Threat | Control |
|---|---|
| Malicious upload | ffprobe validation, duration + size caps, extension/MIME cross-check |
| Path traversal | `sanitizeFilename`, `assertSafeStorageKey`, workspace escape guard |
| Object enumeration | 128-bit random storage keys |
| SSRF (Telegram file fetch) | https-only, host allowlist, no IP literals, no embedded credentials |
| Forged Telegram updates | constant-time secret-token comparison |
| Credential stuffing | scrypt hashing, per-route rate limits, identical error for bad password and unknown account |
| Session theft from a DB dump | only token hashes stored |
| Secret leakage into logs | `redact()` on every log payload, including signed-URL detection |
| CSRF | `SameSite=Lax` cookies + explicit CORS allowlist |
| Unbounded retention | `expiresAt` + worker sweeper |

Production boot **fails** on placeholder secrets, `STORAGE_DRIVER=local`, or an
empty CORS allowlist — see `envSchema.superRefine`.

## 10. Observability

Structured JSON on stdout, one object per line. `requestId` on every API line;
`jobId` + `projectId` on every worker line. Metrics ride the same channel with
`metric: true` (stage durations, provider latency, overflow ratio, TTS counts),
so a log drain aggregates them without a separate agent.

`/health` never touches a dependency (a Redis blip must not restart a healthy
container). `/ready` checks Postgres, Redis and FFmpeg.
