import type { Page, Route } from '@playwright/test';

/**
 * API doubles for the E2E suite.
 *
 * Every response shape here mirrors the real API's contract, so a breaking
 * change to that contract shows up as a failing E2E test rather than a
 * production incident.
 */

export const API_ORIGIN = 'http://127.0.0.1:4999';

/**
 * CORS headers that work with `credentials: 'include'`.
 *
 * A wildcard `access-control-allow-origin` is REJECTED by the browser for
 * credentialed requests, so the origin must be echoed back explicitly — the
 * same constraint the real API's allowlist satisfies.
 */
function corsHeaders(route: Route): Record<string, string> {
  const origin = route.request().headers()['origin'] ?? '*';
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-headers': 'content-type,authorization,idempotency-key,x-request-id',
    'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  };
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: corsHeaders(route),
    body: JSON.stringify(body),
  });

export const USER = {
  id: 'user-e2e',
  email: 'demo@filmo.ai',
  name: 'Demo',
  locale: 'uz',
  defaultTargetLanguage: 'en',
};

export function projectFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'project-e2e',
    title: 'Interview clip',
    sourceLanguage: 'en',
    detectedLanguage: 'en',
    targetLanguage: 'uz',
    durationMs: 42_000,
    status: 'COMPLETED',
    progress: 100,
    capabilityStatus: 'experimental',
    capabilityWarnings: ['tts:uz'],
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:05:00.000Z',
    expiresAt: '2026-01-04T10:00:00.000Z',
    source: 'web',
    originalUrl: `${API_ORIGIN}/fake/original.mp4`,
    dubbedUrl: `${API_ORIGIN}/fake/dubbed.mp4`,
    demoMode: false,
    media: { sizeBytes: 12_000_000, container: 'mp4', width: 1920, height: 1080, hasAudio: true },
    speakers: [
      {
        id: 'SPEAKER_00',
        label: 'SPEAKER_00',
        voiceId: 'openai:marin',
        colorIndex: 0,
        totalSpeakingMs: 20_000,
        segmentCount: 3,
      },
      {
        id: 'SPEAKER_01',
        label: 'SPEAKER_01',
        voiceId: 'openai:cedar',
        colorIndex: 1,
        totalSpeakingMs: 15_000,
        segmentCount: 2,
      },
    ],
    segments: [
      {
        id: 'seg-0',
        speakerId: 'SPEAKER_00',
        startMs: 0,
        endMs: 3_000,
        sourceText: 'We shot the whole sequence in a single take.',
        translatedText: 'Butun sahnani bitta dublda suratga oldik.',
        confidence: 0.94,
      },
      {
        id: 'seg-1',
        speakerId: 'SPEAKER_01',
        startMs: 3_200,
        endMs: 6_000,
        sourceText: 'And the lighting held up perfectly.',
        translatedText: "Yorug'lik esa mukammal darajada saqlanib qoldi.",
        confidence: 0.91,
      },
    ],
    job: {
      id: 'job-e2e',
      projectId: 'project-e2e',
      status: 'COMPLETED',
      stage: 'COMPLETED',
      progress: 100,
      attempt: 1,
      maxAttempts: 3,
      errorCode: null,
      startedAt: '2026-01-01T10:00:10.000Z',
      finishedAt: '2026-01-01T10:05:00.000Z',
      updatedAt: '2026-01-01T10:05:00.000Z',
      events: [],
    },
    ...overrides,
  };
}

export type MockOptions = {
  authenticated?: boolean;
  projects?: Record<string, unknown>[];
  project?: Record<string, unknown>;
  /** Force a specific error code from POST /v1/projects. */
  createError?: { status: number; code: string; details?: Record<string, unknown> };
};

/** Install all API route handlers on a page. Call before `page.goto`. */
export async function mockApi(page: Page, options: MockOptions = {}): Promise<void> {
  const authenticated = options.authenticated ?? true;

  await page.route(`${API_ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();

    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders(route) });
      return;
    }

    if (path === '/v1/auth/me') {
      if (!authenticated) {
        await json(route, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } }, 401);
        return;
      }
      await json(route, { user: USER });
      return;
    }

    if (path === '/v1/auth/sign-in' || path === '/v1/auth/sign-up') {
      await json(route, { user: USER });
      return;
    }

    if (path === '/v1/projects' && method === 'GET') {
      if (!authenticated) {
        await json(route, { error: { code: 'UNAUTHORIZED', message: 'Auth required' } }, 401);
        return;
      }
      await json(route, { items: options.projects ?? [], nextCursor: null });
      return;
    }

    if (path === '/v1/uploads/presign') {
      await json(route, {
        uploadUrl: `${API_ORIGIN}/fake-upload`,
        method: 'PUT',
        headers: { 'Content-Type': 'video/mp4' },
        storageKey: 'uploads/user-e2e/2026-01/abc/clip.mp4',
        expiresAt: '2030-01-01T00:00:00.000Z',
        maxBytes: 524_288_000,
      });
      return;
    }

    if (path === '/fake-upload') {
      await route.fulfill({ status: 200, headers: corsHeaders(route), body: '' });
      return;
    }

    if (path === '/v1/projects' && method === 'POST') {
      if (options.createError) {
        await json(
          route,
          {
            error: {
              code: options.createError.code,
              message: 'rejected',
              details: options.createError.details,
            },
          },
          options.createError.status,
        );
        return;
      }
      await json(route, { projectId: 'project-e2e', jobId: 'job-e2e' }, 201);
      return;
    }

    if (path.endsWith('/start') || path.endsWith('/cancel') || path.endsWith('/retry')) {
      await json(route, { jobId: 'job-e2e', status: 'queued' });
      return;
    }

    if (path.startsWith('/v1/projects/')) {
      await json(route, options.project ?? projectFixture());
      return;
    }

    if (path.startsWith('/v1/jobs/') && path.endsWith('/events')) {
      // Fail the SSE stream immediately so the UI exercises its polling
      // fallback rather than hanging on an open connection.
      await route.fulfill({ status: 500, body: '' });
      return;
    }

    if (path.startsWith('/v1/jobs/')) {
      await json(route, (options.project ?? projectFixture()).job);
      return;
    }

    await json(route, { error: { code: 'NOT_FOUND', message: 'unmocked route' } }, 404);
  });

  // Result <video> elements must not attempt a real network fetch.
  await page.route(`${API_ORIGIN}/fake/*`, (route) =>
    route.fulfill({ status: 200, contentType: 'video/mp4', body: '' }),
  );
}
