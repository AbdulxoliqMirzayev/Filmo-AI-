import { AppError, type JobView, type UiLocale } from '@filmo/shared';
import type { Env } from '@filmo/config';

/**
 * Typed client for the Filmo API.
 *
 * The bot deliberately does NOT write projects to the database directly. Going
 * through the API means a Telegram user gets exactly the same validation,
 * consent recording, quota and queueing behaviour as a web user — the shared
 * pipeline claim is enforced by architecture, not by discipline.
 */
export class ApiClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(env: Env) {
    this.baseUrl = env.API_URL.replace(/\/$/, '');
    this.token = env.INTERNAL_API_TOKEN;
  }

  private async request<T>(
    path: string,
    options: { method?: string; body?: unknown; actingUser?: string } = {},
  ): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-token': this.token,
        ...(options.actingUser ? { 'x-acting-user': options.actingUser } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: { code?: string; message?: string; details?: Record<string, unknown> } }
        | null;

      // The API's error code is passed straight through, so the bot can render
      // the same localised message the website shows.
      throw new AppError(
        (payload?.error?.code as never) ?? 'INTERNAL_ERROR',
        payload?.error?.message ?? `API request failed (${response.status})`,
        { details: payload?.error?.details },
      );
    }

    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  async provisionUser(input: {
    telegramId: string;
    username?: string | undefined;
    firstName?: string | undefined;
    locale: UiLocale;
  }): Promise<{ userId: string; telegramUserId: string; locale: UiLocale }> {
    return this.request('/v1/internal/telegram/users', { method: 'POST', body: input });
  }

  async presignUpload(
    userId: string,
    input: { filename: string; contentType: string; sizeBytes: number },
  ): Promise<{ uploadUrl: string; method: string; headers: Record<string, string>; storageKey: string }> {
    return this.request('/v1/uploads/presign', {
      method: 'POST',
      body: input,
      actingUser: userId,
    });
  }

  async createProject(input: {
    telegramId: string;
    storageKey: string;
    originalFilename: string;
    sizeBytes: number;
    sourceLanguage: string | null;
    targetLanguage: string;
    title?: string;
  }): Promise<{ projectId: string; jobId: string; userId: string }> {
    return this.request('/v1/internal/telegram/projects', {
      method: 'POST',
      body: {
        ...input,
        source: 'telegram',
        // Consent is captured by the bot's explicit confirm button before this
        // call is ever made — see the AWAITING_CONSENT state.
        consent: { contentRights: true, aiDisclosure: true },
      },
    });
  }

  async getJob(userId: string, jobId: string): Promise<JobView> {
    return this.request(`/v1/jobs/${jobId}`, { actingUser: userId });
  }

  async getResultUrl(
    projectId: string,
  ): Promise<{ url: string; sizeBytes: number | null; expiresInSeconds: number }> {
    return this.request(`/v1/internal/projects/${projectId}/result-url`);
  }

  async cancelProject(userId: string, projectId: string): Promise<void> {
    await this.request(`/v1/projects/${projectId}/cancel`, {
      method: 'POST',
      actingUser: userId,
    });
  }

  async retryProject(userId: string, projectId: string): Promise<{ jobId: string }> {
    return this.request(`/v1/projects/${projectId}/retry`, {
      method: 'POST',
      actingUser: userId,
    });
  }

  async deleteUserData(telegramId: string): Promise<{ deletedProjects: number }> {
    return this.request(`/v1/internal/telegram/users/${encodeURIComponent(telegramId)}`, {
      method: 'DELETE',
    });
  }
}
