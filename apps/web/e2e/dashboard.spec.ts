import path from 'node:path';
import { expect, test } from '@playwright/test';
import { mockApi, projectFixture } from './fixtures';

// Playwright runs with cwd = apps/web, and transpiles specs to CJS — so
// `import.meta.url` is unavailable here.
const FIXTURE_VIDEO = path.resolve(process.cwd(), 'e2e/assets/sample.mp4');

test.describe('dashboard', () => {
  test('prompts an anonymous visitor to sign in', async ({ page }) => {
    await mockApi(page, { authenticated: false });
    await page.goto('/en/dashboard');
    await expect(page.getByRole('link', { name: /Sign in/i }).last()).toBeVisible();
  });

  test('shows the empty state for a new account', async ({ page }) => {
    await mockApi(page, { projects: [] });
    await page.goto('/en/dashboard');
    await expect(page.getByText(/No projects yet/i)).toBeVisible();
    await expect(page.getByRole('link', { name: /Create your first dub/i })).toBeVisible();
  });

  test('lists existing projects with their status', async ({ page }) => {
    await mockApi(page, {
      projects: [
        projectFixture(),
        projectFixture({ id: 'project-2', title: 'Podcast', status: 'TRANSLATING', progress: 46 }),
      ],
    });
    await page.goto('/en/dashboard');

    await expect(page.getByRole('heading', { name: 'Interview clip' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Podcast' })).toBeVisible();
    // The in-progress card shows the stage as both a badge and a caption.
    await expect(page.getByText('Translating the text').first()).toBeVisible();
    await expect(page.getByRole('progressbar')).toBeVisible();
  });
});

test.describe('upload wizard', () => {
  test('walks through the whole flow and starts a dub', async ({ page }) => {
    await mockApi(page);
    await page.goto('/en/dashboard/new');

    // 1 — file
    await page.getByTestId('file-input').setInputFiles(FIXTURE_VIDEO);

    // 2 — languages
    await expect(page.getByText('Original language of the video')).toBeVisible();
    await page.getByTestId('target-language').selectOption('uz');
    // The experimental warning must appear before the user commits.
    await expect(page.getByText(/AI voice for the selected language is experimental/i)).toBeVisible();
    await page.getByRole('button', { name: /^Continue$/ }).click();

    // 3 — voices
    await expect(page.getByText('Speakers and voices')).toBeVisible();
    await expect(page.getByText(/We do not detect gender or age/i)).toBeVisible();
    await page.getByRole('button', { name: /^Continue$/ }).click();

    // 4 — consent
    const submit = page.getByTestId('submit-dub');
    await expect(submit).toBeDisabled();

    await page.getByTestId('consent-rights').check();
    await expect(submit).toBeDisabled();
    await page.getByTestId('consent-ai').check();
    await expect(submit).toBeEnabled();

    await submit.click();
    await expect(page).toHaveURL(/\/dashboard\/projects\/project-e2e/);
  });

  test('cannot start a dub without both consent boxes', async ({ page }) => {
    await mockApi(page);
    await page.goto('/en/dashboard/new');

    await page.getByTestId('file-input').setInputFiles(FIXTURE_VIDEO);
    await page.getByRole('button', { name: /^Continue$/ }).click();
    await page.getByRole('button', { name: /^Continue$/ }).click();

    await page.getByTestId('consent-rights').check();
    await expect(page.getByTestId('submit-dub')).toBeDisabled();
  });

  test('surfaces a server validation error in the user language', async ({ page }) => {
    await mockApi(page, {
      createError: {
        status: 422,
        code: 'VIDEO_TOO_LONG',
        details: { maxDurationSeconds: 300 },
      },
    });
    await page.goto('/en/dashboard/new');

    await page.getByTestId('file-input').setInputFiles(FIXTURE_VIDEO);
    await page.getByRole('button', { name: /^Continue$/ }).click();
    await page.getByRole('button', { name: /^Continue$/ }).click();
    await page.getByTestId('consent-rights').check();
    await page.getByTestId('consent-ai').check();
    await page.getByTestId('submit-dub').click();

    // Scoped to the form's own alert: Next also renders a global route
    // announcer with role="alert".
    const formError = page.locator('p[role="alert"]');
    await expect(formError).toContainText(/too long/i);
    await expect(formError).toContainText('300');
  });
});

test.describe('processing screen', () => {
  test('shows the current stage and overall progress', async ({ page }) => {
    await mockApi(page, {
      project: projectFixture({
        status: 'GENERATING_VOICES',
        progress: 62,
        dubbedUrl: null,
        job: {
          id: 'job-e2e',
          projectId: 'project-e2e',
          status: 'GENERATING_VOICES',
          stage: 'GENERATING_VOICES',
          progress: 62,
          attempt: 1,
          maxAttempts: 3,
          errorCode: null,
          startedAt: null,
          finishedAt: null,
          updatedAt: '2026-01-01T10:02:00.000Z',
          events: [],
        },
      }),
    });

    await page.goto('/en/dashboard/projects/project-e2e');

    await expect(page.getByTestId('current-stage')).toContainText('Generating AI voices');
    await expect(page.getByTestId('progress-value')).toContainText('62%');
    await expect(page.getByRole('button', { name: /Cancel processing/i })).toBeVisible();
  });

  test('keeps progress after a page reload', async ({ page }) => {
    await mockApi(page, {
      project: projectFixture({ status: 'MIXING', progress: 78, dubbedUrl: null }),
    });

    await page.goto('/en/dashboard/projects/project-e2e');
    await expect(page.getByTestId('progress-value')).toContainText('78%');

    // Progress lives on the server, so a refresh must not reset it to zero.
    await page.reload();
    await expect(page.getByTestId('progress-value')).toContainText('78%');
  });

  test('offers a retry after a failure and localises the error', async ({ page }) => {
    await mockApi(page, {
      project: projectFixture({
        status: 'FAILED',
        progress: 0,
        dubbedUrl: null,
        job: {
          id: 'job-e2e',
          projectId: 'project-e2e',
          status: 'FAILED',
          stage: null,
          progress: 0,
          attempt: 3,
          maxAttempts: 3,
          errorCode: 'TTS_FAILED',
          startedAt: null,
          finishedAt: null,
          updatedAt: '2026-01-01T10:02:00.000Z',
          events: [],
        },
      }),
    });

    await page.goto('/en/dashboard/projects/project-e2e');
    await expect(page.getByText(/Could not generate the AI voice/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Retry$/ })).toBeVisible();
  });
});

test.describe('result screen', () => {
  test('shows both players, the transcript and the AI disclosure', async ({ page }) => {
    await mockApi(page, { project: projectFixture() });
    await page.goto('/en/dashboard/projects/project-e2e');

    await expect(page.getByText('Your dub is ready')).toBeVisible();
    await expect(page.getByTestId('dubbed-video')).toBeVisible();

    // The disclosure must sit beside the result, every time.
    await expect(
      page.getByText(/dubbing voice in this video was generated by artificial intelligence/i).first(),
    ).toBeVisible();

    await expect(page.getByText('We shot the whole sequence in a single take.')).toBeVisible();
    await expect(page.getByText('Butun sahnani bitta dublda suratga oldik.')).toBeVisible();
    await expect(page.getByText('SPEAKER_00').first()).toBeVisible();

    await expect(page.getByRole('link', { name: /Download MP4/i })).toBeVisible();
  });

  test('warns that the language is experimental', async ({ page }) => {
    await mockApi(page, { project: projectFixture({ capabilityStatus: 'experimental' }) });
    await page.goto('/en/dashboard/projects/project-e2e');
    await expect(page.getByText(/AI voice for this language is experimental/i)).toBeVisible();
  });

  test('labels a demo-mode result as not real AI output', async ({ page }) => {
    await mockApi(page, { project: projectFixture({ demoMode: true }) });
    await page.goto('/en/dashboard/projects/project-e2e');

    // A fake result must never be presentable as a genuine one.
    await expect(page.getByText(/not real AI dubbing/i)).toBeVisible();
  });

  test('allows swapping a speaker voice and regenerating', async ({ page }) => {
    await mockApi(page, { project: projectFixture() });
    await page.goto('/en/dashboard/projects/project-e2e');

    const voiceSelect = page.getByLabel(/Change voice — SPEAKER_00/i);
    await voiceSelect.selectOption('openai:nova');
    await expect(voiceSelect).toHaveValue('openai:nova');

    await expect(page.getByRole('button', { name: /^Regenerate$/ })).toBeEnabled();
  });
});
