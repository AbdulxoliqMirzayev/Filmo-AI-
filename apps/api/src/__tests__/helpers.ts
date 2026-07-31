import type { PrismaClient } from '@filmo/database';
import { envSchema, silentLogger, type Env } from '@filmo/config';

/**
 * In-memory Prisma double.
 *
 * The API's integration tests exercise routing, validation, auth, ownership and
 * the error envelope — none of which need a real Postgres. Booting a database
 * in CI for that would be slow and flaky; the pure SQL behaviour is covered by
 * the migration check instead.
 *
 * `seed()` lets each test declare exactly the rows it cares about.
 */
export type FakeData = {
  users: Map<string, Record<string, unknown>>;
  sessions: Map<string, Record<string, unknown>>;
  projects: Map<string, Record<string, unknown>>;
  jobs: Map<string, Record<string, unknown>>;
  speakers: Map<string, Record<string, unknown>>;
  segments: Map<string, Record<string, unknown>>;
  assets: Map<string, Record<string, unknown>>;
  events: Record<string, unknown>[];
  consents: Record<string, unknown>[];
  telegramUsers: Map<string, Record<string, unknown>>;
};

export function createFakeData(): FakeData {
  return {
    users: new Map(),
    sessions: new Map(),
    projects: new Map(),
    jobs: new Map(),
    speakers: new Map(),
    segments: new Map(),
    assets: new Map(),
    events: [],
    consents: [],
    telegramUsers: new Map(),
  };
}

let idCounter = 0;
const nextId = (prefix: string) => `${prefix}-${(idCounter += 1)}`;

/* eslint-disable @typescript-eslint/no-explicit-any */
export function createFakePrisma(data: FakeData): PrismaClient {
  const matches = (row: any, where: any): boolean => {
    if (!where) return true;
    return Object.entries(where).every(([key, value]) => {
      if (value === undefined) return true;
      if (value === null) return row[key] === null || row[key] === undefined;
      if (typeof value === 'object' && 'in' in (value as any)) {
        return (value as any).in.includes(row[key]);
      }
      if (typeof value === 'object' && 'notIn' in (value as any)) {
        return !(value as any).notIn.includes(row[key]);
      }
      if (typeof value === 'object' && 'lt' in (value as any)) {
        return row[key] !== null && row[key] < (value as any).lt;
      }
      return row[key] === value;
    });
  };

  const collection = (store: Map<string, any>, prefix: string) => ({
    findUnique: async ({ where, include, select }: any) => {
      const key = where.id ?? where.tokenHash ?? where.email ?? where.telegramId;
      const row =
        store.get(key) ??
        [...store.values()].find((candidate) =>
          Object.entries(where).every(([field, value]) =>
            typeof value === 'object' && value !== null
              ? Object.entries(value).every(([f, v]) => candidate[f] === v)
              : candidate[field] === value,
          ),
        );
      return row ? hydrate(row, include, select) : null;
    },
    findUniqueOrThrow: async (args: any) => {
      const row = await collection(store, prefix).findUnique(args);
      if (!row) throw new Error('Not found');
      return row;
    },
    findFirst: async ({ where, include, orderBy: _orderBy, select }: any) => {
      const row = [...store.values()].find((candidate) => matches(candidate, where));
      return row ? hydrate(row, include, select) : null;
    },
    findMany: async ({ where, include, take, select }: any = {}) => {
      let rows = [...store.values()].filter((candidate) => matches(candidate, where));
      if (take) rows = rows.slice(0, take);
      return rows.map((row) => hydrate(row, include, select));
    },
    count: async ({ where }: any = {}) =>
      [...store.values()].filter((candidate) => matches(candidate, where)).length,
    create: async ({ data: values }: any) => {
      const row = { id: values.id ?? nextId(prefix), createdAt: new Date(), updatedAt: new Date(), ...values };
      store.set(row.id, row);
      return row;
    },
    createMany: async ({ data: values }: any) => {
      for (const value of Array.isArray(values) ? values : [values]) {
        const row = { id: nextId(prefix), createdAt: new Date(), updatedAt: new Date(), ...value };
        store.set(row.id, row);
      }
      return { count: Array.isArray(values) ? values.length : 1 };
    },
    update: async ({ where, data: values }: any) => {
      const row = store.get(where.id);
      if (!row) throw new Error('Record not found');
      for (const [key, value] of Object.entries(values)) {
        row[key] = typeof value === 'object' && value !== null && 'increment' in (value as any)
          ? (row[key] ?? 0) + (value as any).increment
          : value;
      }
      row.updatedAt = new Date();
      return row;
    },
    updateMany: async ({ where, data: values }: any) => {
      const rows = [...store.values()].filter((candidate) => matches(candidate, where));
      for (const row of rows) Object.assign(row, values);
      return { count: rows.length };
    },
    upsert: async ({ where, create, update }: any) => {
      const existing = [...store.values()].find((candidate) =>
        Object.entries(where).every(([field, value]) =>
          typeof value === 'object' && value !== null
            ? Object.entries(value).every(([f, v]) => candidate[f] === v)
            : candidate[field] === value,
        ),
      );
      if (existing) {
        Object.assign(existing, update);
        return existing;
      }
      const row = { id: nextId(prefix), createdAt: new Date(), updatedAt: new Date(), ...create };
      store.set(row.id, row);
      return row;
    },
    delete: async ({ where }: any) => {
      const row = store.get(where.id);
      store.delete(where.id);
      return row;
    },
    deleteMany: async ({ where }: any = {}) => {
      const rows = [...store.values()].filter((candidate) => matches(candidate, where));
      for (const row of rows) store.delete(row.id);
      return { count: rows.length };
    },
  });

  const hydrate = (row: any, include: any, select: any) => {
    const output = { ...row };
    if (include?.user) output.user = data.users.get(row.userId) ?? null;
    if (include?.project) output.project = data.projects.get(row.projectId) ?? null;
    if (include?.jobs) {
      output.jobs = [...data.jobs.values()]
        .filter((job) => job.projectId === row.id)
        .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
      if (include.jobs?.take) output.jobs = output.jobs.slice(0, include.jobs.take);
      if (include.jobs?.include?.events) {
        output.jobs = output.jobs.map((job: any) => ({
          ...job,
          events: data.events.filter((event) => event.jobId === job.id),
        }));
      }
    }
    if (include?.events) output.events = data.events.filter((event) => event.jobId === row.id);
    if (include?.assets) {
      output.assets = [...data.assets.values()].filter((asset) => asset.projectId === row.id);
    }
    if (include?.speakers) {
      output.speakers = [...data.speakers.values()].filter((s) => s.projectId === row.id);
    }
    if (include?.segments) {
      output.segments = [...data.segments.values()]
        .filter((s) => s.projectId === row.id)
        .map((s) => ({ ...s, translation: s.translation ?? null }));
    }
    if (select) {
      const projected: any = {};
      for (const [key, value] of Object.entries(select)) {
        // Nested relation select, e.g. `project: { select: { userId: true } }`.
        if (value && typeof value === 'object' && key === 'project' && row.projectId) {
          const related = data.projects.get(row.projectId);
          const nested = (value as any).select;
          projected.project = related
            ? nested
              ? Object.fromEntries(Object.keys(nested).map((f) => [f, (related as any)[f]]))
              : related
            : null;
          continue;
        }
        projected[key] = output[key];
      }
      return projected;
    }
    return output;
  };

  const client = {
    user: collection(data.users, 'user'),
    session: collection(data.sessions, 'session'),
    project: collection(data.projects, 'project'),
    dubJob: collection(data.jobs, 'job'),
    speaker: collection(data.speakers, 'speaker'),
    transcriptSegment: collection(data.segments, 'segment'),
    mediaAsset: collection(data.assets, 'asset'),
    telegramUser: collection(data.telegramUsers, 'tguser'),
    telegramSession: collection(new Map(), 'tgsession'),
    translation: collection(new Map(), 'translation'),
    voicePreset: collection(new Map(), 'voice'),
    usageRecord: collection(new Map(), 'usage'),
    jobEvent: {
      ...collection(new Map(), 'event'),
      create: async ({ data: values }: any) => {
        const row = { id: nextId('event'), createdAt: new Date(), ...values };
        data.events.push(row);
        return row;
      },
    },
    consentRecord: {
      ...collection(new Map(), 'consent'),
      createMany: async ({ data: values }: any) => {
        for (const value of values) data.consents.push({ id: nextId('consent'), ...value });
        return { count: values.length };
      },
    },
    account: collection(new Map(), 'account'),
    $transaction: async (arg: any) =>
      typeof arg === 'function' ? arg(client) : Promise.all(arg),
    $queryRaw: async () => [{ '?column?': 1 }],
    $disconnect: async () => undefined,
  };

  return client as unknown as PrismaClient;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export function testEnv(overrides: Record<string, string> = {}): Env {
  return envSchema.parse({
    NODE_ENV: 'test',
    PROVIDER_MODE: 'mock',
    STORAGE_DRIVER: 'local',
    LOCAL_STORAGE_DIR: './.storage-test',
    AUTH_SECRET: 'test-secret-value-that-is-long-enough',
    INTERNAL_API_TOKEN: 'test-internal-token',
    CORS_ALLOWED_ORIGINS: 'http://localhost:3000',
    REDIS_URL: 'redis://localhost:6379',
    ...overrides,
  });
}

export { silentLogger };
