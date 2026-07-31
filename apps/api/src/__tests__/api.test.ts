import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createFakeData, createFakePrisma, silentLogger, testEnv, type FakeData } from './helpers.js';
import { hashToken } from '../lib/session.js';
import { hashPassword } from '../lib/password.js';

/**
 * API integration tests.
 *
 * Redis and BullMQ are mocked: these tests are about HTTP behaviour —
 * validation, authentication, ownership, the error envelope and the webhook
 * secret — not about whether ioredis works.
 */
const enqueued: unknown[] = [];
const cancelled: string[] = [];
const pushed: string[] = [];

vi.mock('../lib/queue.js', () => ({
  enqueueDubJob: vi.fn(async (payload: unknown) => {
    enqueued.push(payload);
  }),
  removeDubJob: vi.fn(async () => undefined),
  requestCancel: vi.fn(async (jobId: string) => {
    cancelled.push(jobId);
  }),
  readProgress: vi.fn(async () => null),
  checkRedis: vi.fn(async () => true),
  queueStats: vi.fn(async () => ({ waiting: 0, active: 0 })),
  closeQueue: vi.fn(async () => undefined),
  getRedis: () => ({
    lpush: async (_key: string, value: string) => {
      pushed.push(value);
      return 1;
    },
    ltrim: async () => 'OK',
  }),
}));

const env = testEnv();
let data: FakeData;
let app: FastifyInstance;

async function build(): Promise<FastifyInstance> {
  const { buildServer } = await import('../server.js');
  return buildServer({ env, prisma: createFakePrisma(data), logger: silentLogger });
}

/** Create a signed-in user and return the cookie header for it. */
async function signedIn(userId = 'user-1'): Promise<string> {
  data.users.set(userId, {
    id: userId,
    email: `${userId}@example.com`,
    name: 'Test',
    role: 'USER',
    locale: 'uz',
    isAnonymous: false,
    passwordHash: await hashPassword('password123'),
    createdAt: new Date(),
  });

  const token = `token-${userId}`;
  data.sessions.set('session-1', {
    id: 'session-1',
    userId,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + 3_600_000),
    lastUsedAt: new Date(),
  });

  return `filmo_session=${token}`;
}

function seedProject(userId: string, projectId = 'project-1', status = 'UPLOADED') {
  data.projects.set(projectId, {
    id: projectId,
    userId,
    title: 'Test project',
    source: 'WEB',
    sourceLanguage: 'en',
    detectedLanguage: null,
    targetLanguage: 'uz',
    capabilityStatus: 'EXPERIMENTAL',
    capabilityWarnings: ['tts:uz'],
    durationMs: 60_000,
    demoMode: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    expiresAt: new Date(Date.now() + 3_600_000),
    deletedAt: null,
  });

  data.jobs.set('job-1', {
    id: 'job-1',
    projectId,
    status,
    progress: 5,
    attempt: 0,
    maxAttempts: 3,
    errorCode: null,
    cancelRequested: false,
    startedAt: null,
    finishedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  data.assets.set('asset-1', {
    id: 'asset-1',
    projectId,
    kind: 'ORIGINAL_VIDEO',
    storageKey: `uploads/${userId}/2026-01/abc/video.mp4`,
    sizeBytes: BigInt(1000),
    deletedAt: null,
  });
}

beforeEach(async () => {
  data = createFakeData();
  enqueued.length = 0;
  cancelled.length = 0;
  pushed.length = 0;
  app = await build();
});

afterAll(async () => {
  await app?.close();
});

// ---------------------------------------------------------------------------

describe('health and readiness', () => {
  it('reports liveness without touching dependencies', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok', service: 'api' });
  });

  it('reports readiness with dependency checks', async () => {
    const response = await app.inject({ method: 'GET', url: '/ready' });
    expect(response.json().checks).toMatchObject({ database: true, redis: true });
  });

  it('publishes an honest capability document', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/meta' });
    const body = response.json();

    const uz = (body.languages as { code: string; tts: string }[]).find((l) => l.code === 'uz');
    expect(uz?.tts).toBe('experimental');
    expect(body.demoMode).toBe(true);
    expect(body.limits.maxVideoDurationSeconds).toBe(300);
  });
});

describe('error envelope', () => {
  it('returns a stable code, message and request id', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/does-not-exist' });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toMatchObject({ code: 'NOT_FOUND' });
    expect(response.json().error.requestId).toBeTruthy();
    expect(response.headers['x-request-id']).toBeTruthy();
  });

  it('echoes a caller-supplied request id for correlation', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'trace-abc' },
    });
    expect(response.headers['x-request-id']).toBe('trace-abc');
  });

  it('never leaks a stack trace', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/projects' });
    expect(response.payload).not.toContain('at ');
    expect(response.payload).not.toContain('stack');
  });
});

describe('authentication', () => {
  it('rejects unauthenticated access to projects', async () => {
    const response = await app.inject({ method: 'GET', url: '/v1/projects' });
    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHORIZED');
  });

  it('accepts a valid session cookie', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'GET',
      url: '/v1/projects',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([]);
  });

  it('signs a user in and sets an httpOnly cookie', async () => {
    data.users.set('user-9', {
      id: 'user-9',
      email: 'real@example.com',
      passwordHash: await hashPassword('correct-horse'),
      name: null,
      role: 'USER',
      locale: 'uz',
      isAnonymous: false,
    });

    const response = await app.inject({
      method: 'POST',
      url: '/v1/auth/sign-in',
      payload: { email: 'real@example.com', password: 'correct-horse' },
    });

    expect(response.statusCode).toBe(200);
    const setCookie = String(response.headers['set-cookie']);
    expect(setCookie).toContain('filmo_session=');
    expect(setCookie).toContain('HttpOnly');
  });

  it('rejects a wrong password with the same code as an unknown account', async () => {
    data.users.set('user-9', {
      id: 'user-9',
      email: 'real@example.com',
      passwordHash: await hashPassword('correct-horse'),
      role: 'USER',
      locale: 'uz',
      isAnonymous: false,
    });

    const wrongPassword = await app.inject({
      method: 'POST',
      url: '/v1/auth/sign-in',
      payload: { email: 'real@example.com', password: 'nope' },
    });
    const unknownUser = await app.inject({
      method: 'POST',
      url: '/v1/auth/sign-in',
      payload: { email: 'ghost@example.com', password: 'nope' },
    });

    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownUser.statusCode).toBe(401);
    expect(wrongPassword.json().error.code).toBe(unknownUser.json().error.code);
  });
});

describe('presigned upload', () => {
  it('issues a presigned URL for a valid video', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/uploads/presign',
      headers: { cookie },
      payload: { filename: 'clip.mp4', contentType: 'video/mp4', sizeBytes: 1_000_000 },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.storageKey).toMatch(/^uploads\/user-1\//);
    expect(body.uploadUrl).toContain('sig=');
    // The key must be unguessable, not derived from the filename alone.
    expect(body.storageKey).toMatch(/[0-9a-f]{32}/);
  });

  it('rejects a non-video file before any URL is issued', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/uploads/presign',
      headers: { cookie },
      payload: { filename: 'notes.pdf', contentType: 'application/pdf', sizeBytes: 100 },
    });
    expect(response.statusCode).toBe(415);
    expect(response.json().error.code).toBe('UNSUPPORTED_FORMAT');
  });

  it('rejects an oversize file', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/uploads/presign',
      headers: { cookie },
      payload: { filename: 'huge.mp4', contentType: 'video/mp4', sizeBytes: 10 ** 12 },
    });
    expect(response.statusCode).toBe(413);
    expect(response.json().error.code).toBe('FILE_TOO_LARGE');
  });
});

describe('project creation', () => {
  const payload = {
    storageKey: 'uploads/user-1/2026-01/abc/video.mp4',
    originalFilename: 'video.mp4',
    sizeBytes: 5_000_000,
    sourceLanguage: 'en',
    targetLanguage: 'uz',
    clientDurationMs: 60_000,
    consent: { contentRights: true, aiDisclosure: true },
  };

  it('creates a project and an initial job', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { cookie },
      payload,
    });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.projectId).toBeTruthy();
    expect(body.jobId).toBeTruthy();

    const project = data.projects.get(body.projectId);
    // The experimental status of the uz voice must be recorded on the project.
    expect(project?.capabilityStatus).toBe('EXPERIMENTAL');
    expect(project?.capabilityWarnings).toContain('tts:uz');
  });

  it('records both consent statements', async () => {
    const cookie = await signedIn();
    await app.inject({ method: 'POST', url: '/v1/projects', headers: { cookie }, payload });

    expect(data.consents).toHaveLength(2);
    expect(data.consents.map((c) => c.kind).sort()).toEqual(['AI_DISCLOSURE', 'CONTENT_RIGHTS']);
    expect(data.consents.every((c) => c.granted === true)).toBe(true);
  });

  it('refuses to create a project without consent', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { cookie },
      payload: { ...payload, consent: { contentRights: true, aiDisclosure: false } },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a video longer than the 5 minute limit', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { cookie },
      payload: { ...payload, clientDurationMs: 400_000 },
    });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('VIDEO_TOO_LONG');
    expect(response.json().error.details.maxDurationSeconds).toBe(300);
  });

  it('rejects a target language whose voice is disabled', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { cookie },
      // `tk` is a known code, so Zod accepts it; the capability registry is
      // what rejects it, which is exactly the layering we want.
      payload: { ...payload, targetLanguage: 'tk' },
    });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('LANGUAGE_NOT_SUPPORTED');
  });

  it('rejects a completely unknown language code at the schema layer', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects',
      headers: { cookie },
      payload: { ...payload, targetLanguage: 'zz' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('is idempotent for a repeated Idempotency-Key', async () => {
    const cookie = await signedIn();
    const headers = { cookie, 'idempotency-key': 'same-key' };

    const first = await app.inject({ method: 'POST', url: '/v1/projects', headers, payload });
    const second = await app.inject({ method: 'POST', url: '/v1/projects', headers, payload });

    expect(first.json().projectId).toBe(second.json().projectId);
    expect(data.projects.size).toBe(1);
  });
});

describe('queueing, cancel and retry', () => {
  it('enqueues a job on start', async () => {
    const cookie = await signedIn();
    seedProject('user-1');

    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/start',
      headers: { cookie },
      payload: {},
    });

    expect(response.statusCode).toBe(200);
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]).toMatchObject({ jobId: 'job-1', projectId: 'project-1' });
  });

  it('flags a running job for cancellation', async () => {
    const cookie = await signedIn();
    seedProject('user-1', 'project-1', 'TRANSCRIBING');

    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/cancel',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(cancelled).toContain('job-1');
    expect(data.jobs.get('job-1')?.cancelRequested).toBe(true);
  });

  it('refuses to cancel a job that already finished', async () => {
    const cookie = await signedIn();
    seedProject('user-1', 'project-1', 'COMPLETED');

    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/cancel',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('JOB_NOT_RETRYABLE');
  });

  it('retries a failed job by creating a fresh one', async () => {
    const cookie = await signedIn();
    seedProject('user-1', 'project-1', 'FAILED');

    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/retry',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
    expect(data.jobs.size).toBe(2);
    expect(enqueued).toHaveLength(1);
  });

  it('refuses to retry a completed job', async () => {
    const cookie = await signedIn();
    seedProject('user-1', 'project-1', 'COMPLETED');

    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/retry',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(409);
  });
});

describe('result access control', () => {
  it('hides another user project behind a 404, not a 403', async () => {
    const cookie = await signedIn('user-1');
    seedProject('user-2', 'project-of-someone-else');

    const response = await app.inject({
      method: 'GET',
      url: '/v1/projects/project-of-someone-else',
      headers: { cookie },
    });

    // 404, deliberately: a 403 would confirm the id exists.
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('NOT_FOUND');
  });

  it('refuses to cancel another user job', async () => {
    const cookie = await signedIn('user-1');
    seedProject('user-2', 'project-1', 'TRANSCRIBING');

    const response = await app.inject({
      method: 'POST',
      url: '/v1/projects/project-1/cancel',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(404);
    expect(cancelled).toHaveLength(0);
  });

  it('returns the owner their own project with a signed URL', async () => {
    const cookie = await signedIn('user-1');
    seedProject('user-1');

    const response = await app.inject({
      method: 'GET',
      url: '/v1/projects/project-1',
      headers: { cookie },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.originalUrl).toContain('sig=');
    expect(body.demoMode).toBe(true);
    expect(body.capabilityWarnings).toContain('tts:uz');
  });
});

describe('telegram webhook', () => {
  it('rejects an update with no secret', async () => {
    const secured = await (async () => {
      const { buildServer } = await import('../server.js');
      return buildServer({
        env: testEnv({ TELEGRAM_WEBHOOK_SECRET: 'super-secret' }),
        prisma: createFakePrisma(data),
        logger: silentLogger,
      });
    })();

    const response = await secured.inject({
      method: 'POST',
      url: '/v1/telegram/webhook',
      payload: { update_id: 1 },
    });

    expect(response.statusCode).toBe(403);
    expect(pushed).toHaveLength(0);
    await secured.close();
  });

  it('rejects an update with the wrong secret', async () => {
    const { buildServer } = await import('../server.js');
    const secured = await buildServer({
      env: testEnv({ TELEGRAM_WEBHOOK_SECRET: 'super-secret' }),
      prisma: createFakePrisma(data),
      logger: silentLogger,
    });

    const response = await secured.inject({
      method: 'POST',
      url: '/v1/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': 'wrong' },
      payload: { update_id: 1 },
    });

    expect(response.statusCode).toBe(403);
    expect(pushed).toHaveLength(0);
    await secured.close();
  });

  it('accepts and queues an update with the correct secret', async () => {
    const { buildServer } = await import('../server.js');
    const secured = await buildServer({
      env: testEnv({ TELEGRAM_WEBHOOK_SECRET: 'super-secret' }),
      prisma: createFakePrisma(data),
      logger: silentLogger,
    });

    const response = await secured.inject({
      method: 'POST',
      url: '/v1/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': 'super-secret' },
      payload: { update_id: 42 },
    });

    expect(response.statusCode).toBe(200);
    expect(pushed).toHaveLength(1);
    expect(JSON.parse(pushed[0]!)).toMatchObject({ update_id: 42 });
    await secured.close();
  });
});

describe('internal endpoints', () => {
  it('are closed to normal users', async () => {
    const cookie = await signedIn();
    const response = await app.inject({
      method: 'POST',
      url: '/v1/internal/telegram/users',
      headers: { cookie },
      payload: { telegramId: '123', locale: 'uz' },
    });
    expect(response.statusCode).toBe(403);
  });

  it('provision a shadow user for a Telegram account', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/v1/internal/telegram/users',
      headers: { 'x-internal-token': 'test-internal-token' },
      payload: { telegramId: '555', locale: 'ru', firstName: 'Ali' },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.userId).toBeTruthy();

    const user = data.users.get(body.userId);
    // A Telegram-only account must not be signable-into from the web.
    expect(user?.isAnonymous).toBe(true);
    expect(user?.passwordHash).toBeUndefined();
  });
});

describe('OpenAPI', () => {
  it('publishes a spec covering the documented routes', async () => {
    const response = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(response.statusCode).toBe(200);

    const spec = response.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining([
        '/v1/uploads/presign',
        '/v1/projects',
        '/v1/projects/{id}',
        '/v1/projects/{id}/start',
        '/v1/projects/{id}/cancel',
        '/v1/projects/{id}/retry',
        '/v1/jobs/{id}',
        '/v1/jobs/{id}/events',
        '/v1/telegram/webhook',
        '/health',
        '/ready',
      ]),
    );
  });
});
