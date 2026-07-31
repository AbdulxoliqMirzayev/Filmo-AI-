# Deployment

Four deployable units: **web** (Vercel) and **api / worker / telegram-bot**
(Railway), plus managed Postgres and Redis.

---

## 1. Object storage (do this first)

Everything else needs a bucket. Any S3-compatible provider works — Cloudflare
R2, AWS S3, Backblaze B2, MinIO.

1. Create a bucket, e.g. `filmo-media`. Keep it **private**.
2. Create an access key limited to that bucket
   (`GetObject`, `PutObject`, `DeleteObject`, `ListBucket`).
3. Configure CORS so the browser can PUT directly to a presigned URL:

```json
[
  {
    "AllowedOrigins": ["https://your-app.vercel.app"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```

> Omitting the CORS rule is the single most common cause of "upload silently
> fails in the browser but works with curl".

Cloudflare R2 endpoint format:
`https://<account-id>.r2.cloudflarestorage.com` with `S3_REGION=auto` and
`S3_FORCE_PATH_STYLE=true`.

---

## 2. Railway — API, worker, bot

### 2.1 Project and datastores

```bash
railway login
railway init            # creates the project
railway add --database postgres
railway add --database redis
```

Railway injects `DATABASE_URL` and `REDIS_URL`. Reference them from each
service with `${{Postgres.DATABASE_URL}}` and `${{Redis.REDIS_URL}}`.

### 2.2 Create three services from the same repository

| Service | Config | Start command |
|---|---|---|
| `api` | `infra/railway/api.json` | `pnpm db:migrate:deploy && pnpm --filter @filmo/api start` |
| `worker` | `infra/railway/worker.json` | `pnpm --filter @filmo/worker start` |
| `telegram-bot` | `infra/railway/telegram-bot.json` | `pnpm --filter @filmo/telegram-bot start` |

In each service: **Settings → Config-as-code path** → the file above.

**FFmpeg** is provisioned through the Nixpacks `ffmpeg-full` package in the api
and worker configs. Verify after deploy:

```bash
railway run --service worker ffmpeg -version
```

Only the **api** service needs a public domain. Generate one under
Settings → Networking; that URL becomes `API_URL`.

### 2.3 Environment variables

Shared by all three services:

```env
NODE_ENV=production
DATABASE_URL=${{Postgres.DATABASE_URL}}
REDIS_URL=${{Redis.REDIS_URL}}

APP_URL=https://your-app.vercel.app
API_URL=https://filmo-api.up.railway.app

PROVIDER_MODE=openai
OPENAI_API_KEY=sk-...

STORAGE_DRIVER=s3
S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com
S3_REGION=auto
S3_BUCKET=filmo-media
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
S3_FORCE_PATH_STYLE=true

AUTH_SECRET=<openssl rand -base64 32>
INTERNAL_API_TOKEN=<openssl rand -base64 32>
CORS_ALLOWED_ORIGINS=https://your-app.vercel.app

SIGNED_URL_TTL_SECONDS=3600
MEDIA_RETENTION_HOURS=72
MAX_VIDEO_DURATION_SECONDS=300
MAX_UPLOAD_BYTES=524288000
```

API only:

```env
PORT=4000
```

Worker only:

```env
WORKER_CONCURRENCY=2
FFMPEG_PATH=/nix/var/nix/profiles/default/bin/ffmpeg   # only if auto-detection fails
```

Bot only:

```env
TELEGRAM_BOT_TOKEN=123456:ABC...
TELEGRAM_WEBHOOK_SECRET=<openssl rand -hex 32>
TELEGRAM_WEBHOOK_URL=https://filmo-api.up.railway.app/v1/telegram/webhook
TELEGRAM_MODE=webhook
```

> `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` must **also** be set on the
> `api` service — it is the process that receives and verifies the webhook.

**The API refuses to start in production** with a placeholder `AUTH_SECRET`,
`STORAGE_DRIVER=local`, or an empty `CORS_ALLOWED_ORIGINS`. That is intentional:
a misconfigured deploy should fail loudly at boot, not leak data quietly.

### 2.4 Migrations

The api service runs `pnpm db:migrate:deploy` before starting, so a deploy
applies pending migrations automatically. To run one by hand:

```bash
railway run --service api pnpm db:migrate:deploy
railway run --service api pnpm db:seed     # voice catalogue
```

### 2.5 Scaling

- `worker`: raise replicas for throughput. The Redis lock stops two replicas
  taking the same job.
- `api`: raise replicas for request volume; it is stateless apart from the DB.
- `telegram-bot`: keep at **1 replica**. Two would both drain the update list
  and interleave conversation state.

---

## 3. Vercel — web

```bash
vercel link
```

Project settings:

| Setting | Value |
|---|---|
| Framework | Next.js |
| Root directory | `.` (repository root — `vercel.json` handles the rest) |
| Build command | `pnpm --filter @filmo/web build` |
| Install command | `pnpm install --frozen-lockfile` |
| Output directory | `apps/web/.next` |
| Node version | 20.x |

Environment variables (Production **and** Preview):

```env
NEXT_PUBLIC_API_URL=https://filmo-api.up.railway.app
NEXT_PUBLIC_APP_URL=https://your-app.vercel.app
NEXT_PUBLIC_MAX_VIDEO_DURATION_SECONDS=300
NEXT_PUBLIC_MAX_UPLOAD_BYTES=524288000
```

`NEXT_PUBLIC_*` values are **baked in at build time**. Changing one requires a
redeploy, not just a restart.

After the first deploy, add the Vercel URL to `CORS_ALLOWED_ORIGINS` on Railway
and redeploy the api service. Preview deployments get rotating URLs, so either
add each one or point previews at a staging API.

### What must never run on Vercel

FFmpeg, transcription, TTS and video rendering. Vercel functions have a hard
execution ceiling that a 5-minute render exceeds. The web app only ever calls
the Railway API.

---

## 4. Telegram bot

1. Create the bot with [@BotFather](https://t.me/BotFather) → `/newbot`.
2. Copy the token into `TELEGRAM_BOT_TOKEN` on **both** `api` and `telegram-bot`.
3. Generate a webhook secret: `openssl rand -hex 32`.
4. Register the webhook once the api service is live:

```bash
railway run --service telegram-bot pnpm --filter @filmo/telegram-bot webhook:set
```

5. Verify:

```bash
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```

`pending_update_count` should be 0 and `last_error_message` absent.

### How updates flow

Telegram → `POST /v1/telegram/webhook` on the **api** (it already has TLS and a
public hostname) → secret verified in constant time → raw update pushed to a
Redis list → the **bot** service drains it with a blocking pop.

That indirection means a bot restart drops zero updates: they queue in Redis.

Local development uses long polling instead — set `TELEGRAM_MODE=polling` and no
public URL is needed.

### Platform limits (enforced in `TELEGRAM_LIMITS`)

- Bots download files up to **20 MB** via `getFile`.
- Bots upload up to **50 MB**. Above that we send an expiring download link.
- Status messages are **edited**, never re-sent, and throttled to one edit per
  3 s to stay clear of per-chat rate limits.

---

## 5. Docker (alternative to Nixpacks)

```bash
docker build -f infra/docker/Dockerfile.api           -t filmo-api .
docker build -f infra/docker/Dockerfile.worker        -t filmo-worker .
docker build -f infra/docker/Dockerfile.telegram-bot  -t filmo-bot .
```

All three run as a non-root user and ship production dependencies only.

---

## 6. Post-deploy checklist

```bash
curl https://filmo-api.up.railway.app/health
curl https://filmo-api.up.railway.app/ready
curl https://filmo-api.up.railway.app/v1/meta | jq '.limits, .demoMode'
```

- [ ] `/ready` reports `database: true`, `redis: true`, `ffmpeg: true`
- [ ] `/v1/meta` reports `demoMode: false` (i.e. `PROVIDER_MODE=openai`)
- [ ] Web loads at `/uz`, `/ru` and `/en`
- [ ] Sign-up works and sets a cookie
- [ ] A short upload reaches `COMPLETED` and the MP4 plays
- [ ] Telegram `/start` responds and a dub completes end-to-end
- [ ] `getWebhookInfo` shows no errors
- [ ] Worker logs show `retention sweep` within ~15 minutes
