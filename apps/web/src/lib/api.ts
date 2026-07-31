import type {
  JobView,
  Paginated,
  PresignedUpload,
  ProjectDetail,
  ProjectSummary,
} from '@filmo/shared';

/**
 * Browser-side API client.
 *
 * Everything heavy lives on Railway; the Vercel deployment only talks to it.
 * No FFmpeg, no transcription and no rendering ever runs in a Next.js function
 * — those would blow past the execution limit and are why the API/worker are
 * deployed separately.
 *
 * `credentials: 'include'` carries the session cookie cross-origin, which is
 * why the API's CORS allowlist has to name the web origin explicitly.
 */

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: string,
    message: string,
    status: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

async function request<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string } = {},
): Promise<T> {
  const { idempotencyKey, ...init } = options;

  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      ...init.headers,
    },
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: { code?: string; message?: string; details?: Record<string, unknown> };
    } | null;

    throw new ApiError(
      payload?.error?.code ?? 'INTERNAL_ERROR',
      payload?.error?.message ?? `Request failed (${response.status})`,
      response.status,
      payload?.error?.details,
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export type SessionUser = {
  id: string;
  email: string;
  name: string | null;
  locale: string;
  defaultTargetLanguage?: string | null;
};

export const api = {
  // --- auth ---------------------------------------------------------------
  me: () => request<{ user: SessionUser }>('/v1/auth/me'),

  signIn: (body: { email: string; password: string }) =>
    request<{ user: SessionUser }>('/v1/auth/sign-in', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  signUp: (body: { email: string; password: string; name?: string; locale: string }) =>
    request<{ user: SessionUser }>('/v1/auth/sign-up', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  signOut: () => request<{ ok: true }>('/v1/auth/sign-out', { method: 'POST' }),

  updateProfile: (body: { locale?: string; name?: string; defaultTargetLanguage?: string | null }) =>
    request<{ user: SessionUser }>('/v1/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  deleteAccount: () =>
    request<{ deletedProjects: number; deletedAssets: number }>('/v1/auth/me', {
      method: 'DELETE',
    }),

  // --- uploads ------------------------------------------------------------
  presignUpload: (body: { filename: string; contentType: string; sizeBytes: number }) =>
    request<PresignedUpload>('/v1/uploads/presign', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  uploadLimits: () =>
    request<{
      maxDurationSeconds: number;
      maxBytes: number;
      acceptedMimeTypes: string[];
      acceptedExtensions: string[];
    }>('/v1/uploads/limits'),

  // --- projects -----------------------------------------------------------
  createProject: (body: unknown, idempotencyKey?: string) =>
    request<{ projectId: string; jobId: string }>('/v1/projects', {
      method: 'POST',
      body: JSON.stringify(body),
      ...(idempotencyKey ? { idempotencyKey } : {}),
    }),

  listProjects: (params: { cursor?: string; limit?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.cursor) query.set('cursor', params.cursor);
    if (params.limit) query.set('limit', String(params.limit));
    const suffix = query.toString() ? `?${query}` : '';
    return request<Paginated<ProjectSummary>>(`/v1/projects${suffix}`);
  },

  getProject: (id: string) => request<ProjectDetail>(`/v1/projects/${id}`),

  deleteProject: (id: string) => request<void>(`/v1/projects/${id}`, { method: 'DELETE' }),

  startProject: (id: string, body: { speakerVoices?: Record<string, string> } = {}) =>
    request<{ jobId: string }>(`/v1/projects/${id}/start`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  cancelProject: (id: string) =>
    request<{ jobId: string }>(`/v1/projects/${id}/cancel`, { method: 'POST' }),

  retryProject: (id: string) =>
    request<{ jobId: string }>(`/v1/projects/${id}/retry`, { method: 'POST' }),

  regenerate: (
    id: string,
    body: {
      targetLanguage?: string;
      fromStage?: 'TRANSLATING' | 'GENERATING_VOICES';
      speakerVoices?: Record<string, string>;
    },
  ) =>
    request<{ jobId: string }>(`/v1/projects/${id}/regenerate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateSpeaker: (projectId: string, speakerId: string, body: { voiceId?: string; label?: string }) =>
    request<{ ok: true }>(`/v1/projects/${projectId}/speakers/${speakerId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  updateTranscript: (projectId: string, segments: { id: string; translatedText: string }[]) =>
    request<{ updated: number }>(`/v1/projects/${projectId}/transcript`, {
      method: 'PATCH',
      body: JSON.stringify({ segments }),
    }),

  // --- jobs ---------------------------------------------------------------
  getJob: (id: string) => request<JobView>(`/v1/jobs/${id}`),

  // --- meta ---------------------------------------------------------------
  meta: () =>
    request<{
      languages: unknown[];
      voices: unknown[];
      limits: {
        maxVideoDurationSeconds: number;
        maxUploadBytes: number;
        mediaRetentionHours: number;
        signedUrlTtlSeconds: number;
      };
      demoMode: boolean;
    }>('/v1/meta'),
};

/**
 * Upload straight to object storage with the presigned URL.
 *
 * XHR rather than fetch purely because it exposes upload progress events, which
 * fetch still does not.
 */
export function uploadToStorage(
  presigned: PresignedUpload,
  file: File,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(presigned.method, presigned.uploadUrl, true);

    for (const [key, value] of Object.entries(presigned.headers)) {
      xhr.setRequestHeader(key, value);
    }

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new ApiError('STORAGE_FAILED', `Upload failed (${xhr.status})`, xhr.status));
    });

    xhr.addEventListener('error', () =>
      reject(new ApiError('STORAGE_FAILED', 'Upload failed', 0)),
    );
    xhr.addEventListener('abort', () => reject(new ApiError('JOB_CANCELLED', 'Upload aborted', 0)));

    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

/**
 * Read a video's real duration in the browser before uploading.
 *
 * This is a courtesy check so a user learns their 8-minute clip is too long
 * *before* waiting for a 400 MB upload — the server still re-verifies with
 * ffprobe, because anything the browser reports can be forged.
 */
export function probeVideoInBrowser(
  file: File,
): Promise<{ durationMs: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';

    const cleanup = () => URL.revokeObjectURL(url);

    video.addEventListener('loadedmetadata', () => {
      const durationMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0;
      cleanup();
      resolve({ durationMs, width: video.videoWidth, height: video.videoHeight });
    });

    video.addEventListener('error', () => {
      cleanup();
      reject(new ApiError('UNSUPPORTED_FORMAT', 'Could not read this video', 0));
    });

    video.src = url;
  });
}
