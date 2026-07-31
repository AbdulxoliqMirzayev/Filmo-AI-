import type { Bot } from 'grammy';
import {
  AI_VOICE_DISCLOSURE,
  AppError,
  TELEGRAM_LIMITS,
  formatFileSize,
  isTerminalStatus,
  type UiLocale,
} from '@filmo/shared';
import { createTranslator, translateError, translateStage } from '@filmo/i18n';
import type { PrismaClient } from '@filmo/database';
import type { Env, Logger } from '@filmo/config';
import type { ApiClient } from './api-client.js';
import { progressBar, resultKeyboard } from './keyboards.js';

/**
 * Live progress in a single message.
 *
 * Two rules, both learned the hard way with chat bots:
 *
 *  1. **Edit, never re-send.** A new message per update turns a 2-minute job
 *     into 40 notifications and gets the bot muted.
 *  2. **Throttle.** Telegram rate-limits edits per chat; we only edit when the
 *     text would actually change AND at least `progressEditIntervalMs` has
 *     passed. A 429 backs off instead of retrying immediately.
 */

const POLL_INTERVAL_MS = 2_500;
const MAX_WATCH_MS = 30 * 60 * 1000;

export type ProgressWatcherInput = {
  bot: Bot;
  api: ApiClient;
  prisma: PrismaClient;
  env: Env;
  logger: Logger;
  telegramId: string;
  chatId: string;
  userId: string;
  jobId: string;
  projectId: string;
  messageId: number;
  locale: UiLocale;
};

export function startProgressWatcher(input: ProgressWatcherInput): () => void {
  let stopped = false;
  let lastText = '';
  let lastEditAt = 0;

  const stop = (): void => {
    stopped = true;
  };

  const tick = async (): Promise<void> => {
    const startedAt = Date.now();
    const t = createTranslator(input.locale);

    while (!stopped && Date.now() - startedAt < MAX_WATCH_MS) {
      await sleep(POLL_INTERVAL_MS);
      if (stopped) return;

      let job;
      try {
        job = await input.api.getJob(input.userId, input.jobId);
      } catch (error) {
        input.logger.warn('progress poll failed', { jobId: input.jobId, err: error });
        continue;
      }

      if (isTerminalStatus(job.status)) {
        await finish(input, job.status, job.errorCode);
        return;
      }

      const text = t.t('bot.progress', {
        stage: translateStage(input.locale, job.status),
        bar: progressBar(job.progress),
        percent: job.progress,
      });

      const shouldEdit =
        text !== lastText && Date.now() - lastEditAt >= TELEGRAM_LIMITS.progressEditIntervalMs;

      if (shouldEdit) {
        lastText = text;
        lastEditAt = Date.now();
        await input.bot.api
          .editMessageText(input.chatId, input.messageId, text)
          .catch((error: unknown) => {
            // "message is not modified" is expected and harmless; a 429 means
            // we backed off too little, so slow down rather than hammering.
            const description = String((error as { description?: string })?.description ?? '');
            if (description.includes('Too Many Requests')) {
              lastEditAt = Date.now() + 10_000;
            }
          });
      }

      await input.prisma.telegramSession
        .updateMany({
          where: { chatId: input.chatId },
          data: { lastProgress: job.progress, lastEditAt: new Date() },
        })
        .catch(() => undefined);
    }
  };

  void tick();
  return stop;
}

async function finish(
  input: ProgressWatcherInput,
  status: string,
  errorCode: string | null,
): Promise<void> {
  const t = createTranslator(input.locale);

  if (status !== 'COMPLETED') {
    const message =
      status === 'CANCELLED'
        ? t.t('bot.cancelled')
        : translateError(input.locale, errorCode ?? 'INTERNAL_ERROR');

    await input.bot.api
      .editMessageText(input.chatId, input.messageId, message)
      .catch(() => undefined);
    return;
  }

  try {
    const result = await input.api.getResultUrl(input.projectId);

    await input.bot.api
      .editMessageText(
        input.chatId,
        input.messageId,
        t.t('bot.done', { disclosure: AI_VOICE_DISCLOSURE[input.locale] }),
      )
      .catch(() => undefined);

    const canSendFile =
      result.sizeBytes !== null && result.sizeBytes <= TELEGRAM_LIMITS.uploadBytes;

    if (canSendFile) {
      await input.bot.api.sendChatAction(input.chatId, 'upload_video').catch(() => undefined);
      try {
        // Telegram fetches the signed URL itself — no need to stream 50 MB
        // through this process.
        await input.bot.api.sendVideo(input.chatId, result.url, {
          caption: AI_VOICE_DISCLOSURE[input.locale],
          reply_markup: resultKeyboard(input.locale, result.url),
        });
        return;
      } catch (error) {
        input.logger.warn('sendVideo failed, falling back to link', {
          projectId: input.projectId,
          err: error,
        });
      }
    }

    // Too big for Telegram, or the upload failed — hand over an expiring link.
    await input.bot.api.sendMessage(
      input.chatId,
      t.t('bot.tooBigForTelegram', {
        url: result.url,
        hours: Math.max(1, Math.round(result.expiresInSeconds / 3600)),
      }),
      { reply_markup: resultKeyboard(input.locale, result.url) },
    );
  } catch (error) {
    const message =
      error instanceof AppError
        ? translateError(input.locale, error.code, error.details)
        : t.t('bot.errors.generic');
    await input.bot.api.sendMessage(input.chatId, message).catch(() => undefined);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export { formatFileSize };
