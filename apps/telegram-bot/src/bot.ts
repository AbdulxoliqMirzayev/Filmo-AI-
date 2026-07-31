import { Bot, GrammyError, HttpError, type Context } from 'grammy';
import {
  AI_VOICE_DISCLOSURE,
  AppError,
  TELEGRAM_LIMITS,
  checkLanguagePair,
  formatFileSize,
  isUiLocale,
  type UiLocale,
} from '@filmo/shared';
import { createTranslator, resolveLocale, translateError, translateStage } from '@filmo/i18n';
import type { PrismaClient } from '@filmo/database';
import type { Env, Logger } from '@filmo/config';
import { ApiClient } from './api-client.js';
import {
  CB,
  consentKeyboard,
  languageKeyboard,
  localeKeyboard,
  mainKeyboard,
  progressBar,
  resultKeyboard,
} from './keyboards.js';
import { loadSession, resetFlow, saveSession, updateProfile, type SessionRecord } from './session.js';
import { ingestTelegramFile } from './ingest.js';
import { startProgressWatcher } from './progress.js';

export type BotDeps = {
  prisma: PrismaClient;
  env: Env;
  logger: Logger;
  api?: ApiClient;
};

/**
 * The Filmo AI Telegram bot.
 *
 * Flow (mirrors the web wizard exactly):
 *   /start -> locale -> explain -> video -> validate -> source lang ->
 *   target lang -> consent -> job -> live progress -> result -> repeat
 *
 * State lives in Postgres, so a deploy mid-conversation does not lose the
 * user's place.
 */
export function createBot(deps: BotDeps): Bot {
  const { prisma, env, logger } = deps;
  const api = deps.api ?? new ApiClient(env);

  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error('TELEGRAM_BOT_TOKEN is required to start the bot');
  }

  const bot = new Bot(env.TELEGRAM_BOT_TOKEN);

  const context = async (ctx: Context) => {
    const telegramId = String(ctx.from?.id ?? '');
    const chatId = String(ctx.chat?.id ?? telegramId);
    const fallback = resolveLocale(ctx.from?.language_code);
    const session = await loadSession(prisma, { telegramId, chatId }, fallback);
    return { telegramId, chatId, session, t: createTranslator(session.locale) };
  };

  const persist = (telegramId: string, chatId: string, session: SessionRecord) =>
    saveSession(prisma, { telegramId, chatId }, session);

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  bot.command('start', async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);
    await updateProfile(prisma, telegramId, {
      username: ctx.from?.username,
      firstName: ctx.from?.first_name,
    });

    session.state = 'AWAITING_LOCALE';
    await persist(telegramId, chatId, session);

    await ctx.reply(t.t('bot.welcome'), { reply_markup: localeKeyboard() });
  });

  bot.command('lang', async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);
    session.state = 'AWAITING_LOCALE';
    await persist(telegramId, chatId, session);
    await ctx.reply(t.t('bot.chooseLanguage'), { reply_markup: localeKeyboard() });
  });

  bot.command('help', async (ctx) => {
    const { t } = await context(ctx);
    await ctx.reply(t.t('bot.help'));
  });

  bot.command('privacy', async (ctx) => {
    const { t } = await context(ctx);
    await ctx.reply(t.t('bot.privacy', { hours: env.MEDIA_RETENTION_HOURS }));
  });

  bot.command('delete', async (ctx) => {
    const { t } = await context(ctx);
    await ctx.reply(t.t('bot.deleteConfirm'), {
      reply_markup: { inline_keyboard: [[{ text: t.t('common.yes'), callback_data: 'delete:yes' }, { text: t.t('common.no'), callback_data: 'delete:no' }]] },
    });
  });

  bot.command('status', async (ctx) => {
    await sendStatus(ctx);
  });

  bot.command('cancel', async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);

    if (session.projectId) {
      const provisioned = await api.provisionUser({
        telegramId,
        locale: session.locale,
      });
      await api.cancelProject(provisioned.userId, session.projectId).catch(() => undefined);
    }

    const next = resetFlow(session);
    await persist(telegramId, chatId, next);
    await ctx.reply(t.t('bot.cancelled'), { reply_markup: mainKeyboard(session.locale) });
  });

  // -------------------------------------------------------------------------
  // Callback queries
  // -------------------------------------------------------------------------

  bot.callbackQuery(new RegExp(`^${CB.locale}:(.+)$`), async (ctx) => {
    const value = ctx.match?.[1] ?? 'uz';
    const locale: UiLocale = isUiLocale(value) ? value : 'uz';

    const { telegramId, chatId, session } = await context(ctx);
    session.locale = locale;
    session.state = 'AWAITING_VIDEO';
    await persist(telegramId, chatId, session);

    const t = createTranslator(locale);
    await ctx.answerCallbackQuery(t.t('bot.languageSet'));
    await ctx.editMessageText(t.t('bot.explain')).catch(() => undefined);
    await ctx.reply(
      t.t('bot.sendVideo', { size: formatFileSize(TELEGRAM_LIMITS.downloadBytes, locale) }),
      { reply_markup: mainKeyboard(locale) },
    );
  });

  bot.callbackQuery(new RegExp(`^${CB.sourceLanguage}:(.+)$`), async (ctx) => {
    const value = ctx.match?.[1] ?? 'auto';
    const { telegramId, chatId, session, t } = await context(ctx);

    session.sourceLanguage = value === 'auto' ? null : value;
    session.state = 'AWAITING_TARGET_LANGUAGE';
    await persist(telegramId, chatId, session);

    await ctx.answerCallbackQuery();
    await ctx.editMessageText(t.t('bot.askTargetLanguage'), {
      reply_markup: languageKeyboard('target', session.locale, 0),
    });
  });

  bot.callbackQuery(new RegExp(`^${CB.targetLanguage}:(.+)$`), async (ctx) => {
    const target = ctx.match?.[1] ?? 'en';
    const { telegramId, chatId, session, t } = await context(ctx);

    session.targetLanguage = target;
    session.state = 'AWAITING_CONSENT';
    await persist(telegramId, chatId, session);

    const capability = checkLanguagePair(session.sourceLanguage ?? null, target);
    const warning =
      capability.ok && capability.status === 'experimental'
        ? `\n\n${t.t('bot.experimentalWarning')}`
        : '';

    await ctx.answerCallbackQuery();
    await ctx.editMessageText(`${t.t('bot.askConsent')}${warning}`, {
      reply_markup: consentKeyboard(session.locale),
    });
  });

  bot.callbackQuery(new RegExp(`^${CB.page}:(source|target):(\\d+)$`), async (ctx) => {
    const kind = (ctx.match?.[1] ?? 'target') as 'source' | 'target';
    const page = Number(ctx.match?.[2] ?? 0);
    const { session } = await context(ctx);

    await ctx.answerCallbackQuery();
    await ctx
      .editMessageReplyMarkup({ reply_markup: languageKeyboard(kind, session.locale, page) })
      .catch(() => undefined);
  });

  bot.callbackQuery(`${CB.page}:new:0`, async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);
    const next = resetFlow(session);
    await persist(telegramId, chatId, next);
    await ctx.answerCallbackQuery();
    await ctx.reply(
      t.t('bot.sendVideo', { size: formatFileSize(TELEGRAM_LIMITS.downloadBytes, session.locale) }),
      { reply_markup: mainKeyboard(session.locale) },
    );
  });

  bot.callbackQuery(CB.consentAccept, async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);
    await ctx.answerCallbackQuery();

    if (!session.fileId || !session.targetLanguage) {
      await ctx.reply(t.t('bot.errors.generic'));
      return;
    }

    await ctx.editMessageText(t.t('bot.jobCreated')).catch(() => undefined);

    try {
      const provisioned = await api.provisionUser({
        telegramId,
        username: ctx.from?.username,
        firstName: ctx.from?.first_name,
        locale: session.locale,
      });

      // Telegram file -> object storage happens here, in the bot process,
      // because only the bot holds the file token.
      const uploaded = await ingestTelegramFile({
        bot,
        env,
        api,
        userId: provisioned.userId,
        fileId: session.fileId,
        fileName: session.fileName ?? 'video.mp4',
      });

      const project = await api.createProject({
        telegramId,
        storageKey: uploaded.storageKey,
        originalFilename: uploaded.fileName,
        sizeBytes: uploaded.sizeBytes,
        sourceLanguage: session.sourceLanguage ?? null,
        targetLanguage: session.targetLanguage,
      });

      const status = await ctx.reply(
        t.t('bot.progress', {
          stage: translateStage(session.locale, 'UPLOADED'),
          bar: progressBar(0),
          percent: 0,
        }),
      );

      session.state = 'PROCESSING';
      session.projectId = project.projectId;
      session.statusMessageId = status.message_id;
      session.lastProgress = 0;
      await persist(telegramId, chatId, session);

      startProgressWatcher({
        bot,
        api,
        prisma,
        env,
        logger,
        telegramId,
        chatId,
        userId: project.userId,
        jobId: project.jobId,
        projectId: project.projectId,
        messageId: status.message_id,
        locale: session.locale,
      });
    } catch (error) {
      logger.error('failed to start telegram job', { telegramId, err: error });
      await ctx.reply(localizedError(error, session.locale));
      const next = resetFlow(session);
      await persist(telegramId, chatId, next);
    }
  });

  bot.callbackQuery(CB.consentDecline, async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);
    await ctx.answerCallbackQuery();
    const next = resetFlow(session);
    await persist(telegramId, chatId, next);
    await ctx.reply(t.t('bot.cancelled'), { reply_markup: mainKeyboard(session.locale) });
  });

  bot.callbackQuery('delete:yes', async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);
    await ctx.answerCallbackQuery();
    await api.deleteUserData(telegramId).catch(() => undefined);
    const next = resetFlow(session);
    await persist(telegramId, chatId, next);
    await ctx.reply(t.t('bot.deleteDone'));
  });

  bot.callbackQuery('delete:no', async (ctx) => {
    const { t } = await context(ctx);
    await ctx.answerCallbackQuery();
    await ctx.reply(t.t('bot.cancelled'));
  });

  bot.callbackQuery(CB.noop, async (ctx) => {
    await ctx.answerCallbackQuery();
  });

  // -------------------------------------------------------------------------
  // Media
  // -------------------------------------------------------------------------

  /**
   * Accepts a video sent as a video, as a document (Telegram does this for
   * .mkv and for "send without compression"), or as a video note.
   */
  bot.on(['message:video', 'message:document', 'message:video_note'], async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);

    const media =
      ctx.message?.video ??
      ctx.message?.video_note ??
      (isVideoDocument(ctx.message?.document) ? ctx.message?.document : undefined);

    if (!media) {
      await ctx.reply(t.t('bot.errors.notVideo'));
      return;
    }

    const fileSize = media.file_size ?? 0;
    const duration = 'duration' in media ? (media.duration ?? 0) : 0;

    // Reject before downloading: no point pulling 40 MB we will refuse anyway.
    if (duration > env.MAX_VIDEO_DURATION_SECONDS) {
      await ctx.reply(t.t('bot.errors.tooLong'));
      return;
    }

    if (fileSize > TELEGRAM_LIMITS.downloadBytes) {
      await ctx.reply(
        t.t('bot.errors.tooLarge', {
          size: formatFileSize(TELEGRAM_LIMITS.downloadBytes, session.locale),
          url: env.APP_URL,
        }),
      );
      return;
    }

    session.fileId = media.file_id;
    session.fileName =
      ('file_name' in media && media.file_name ? media.file_name : undefined) ?? 'video.mp4';
    session.fileSize = fileSize;
    session.state = 'AWAITING_SOURCE_LANGUAGE';
    await persist(telegramId, chatId, session);

    await ctx.reply(t.t('bot.videoReceived'));
    await ctx.reply(t.t('bot.askSourceLanguage'), {
      reply_markup: languageKeyboard('source', session.locale, 0),
    });
  });

  // -------------------------------------------------------------------------
  // Reply-keyboard buttons (they arrive as plain text)
  // -------------------------------------------------------------------------

  bot.on('message:text', async (ctx) => {
    const { telegramId, chatId, session, t } = await context(ctx);
    const text = ctx.message.text.trim();

    const matches = (key: string): boolean => t.t(key) === text;

    if (matches('bot.buttons.changeLanguage')) {
      session.state = 'AWAITING_LOCALE';
      await persist(telegramId, chatId, session);
      await ctx.reply(t.t('bot.chooseLanguage'), { reply_markup: localeKeyboard() });
      return;
    }
    if (matches('bot.buttons.help')) {
      await ctx.reply(t.t('bot.help'));
      return;
    }
    if (matches('bot.buttons.privacy')) {
      await ctx.reply(t.t('bot.privacy', { hours: env.MEDIA_RETENTION_HOURS }));
      return;
    }
    if (matches('bot.buttons.checkStatus')) {
      await sendStatus(ctx);
      return;
    }
    if (matches('bot.buttons.newDub') || matches('bot.buttons.sendVideo')) {
      const next = resetFlow(session);
      await persist(telegramId, chatId, next);
      await ctx.reply(
        t.t('bot.sendVideo', {
          size: formatFileSize(TELEGRAM_LIMITS.downloadBytes, session.locale),
        }),
        { reply_markup: mainKeyboard(session.locale) },
      );
      return;
    }
    if (matches('bot.buttons.cancel')) {
      await ctx.reply(t.t('bot.cancelled'), { reply_markup: mainKeyboard(session.locale) });
      return;
    }
    if (matches('bot.buttons.deleteData')) {
      await ctx.reply(t.t('bot.deleteConfirm'), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: t.t('common.yes'), callback_data: 'delete:yes' },
              { text: t.t('common.no'), callback_data: 'delete:no' },
            ],
          ],
        },
      });
      return;
    }

    // Anything else: nudge the user back onto the happy path.
    await ctx.reply(
      t.t('bot.sendVideo', { size: formatFileSize(TELEGRAM_LIMITS.downloadBytes, session.locale) }),
      { reply_markup: mainKeyboard(session.locale) },
    );
  });

  async function sendStatus(ctx: Context): Promise<void> {
    const { telegramId, session, t } = await context(ctx);

    if (!session.projectId) {
      await ctx.reply(t.t('bot.noActiveJob'));
      return;
    }

    try {
      const provisioned = await api.provisionUser({ telegramId, locale: session.locale });
      const project = await api.getResultUrl(session.projectId).catch(() => null);

      if (project) {
        await ctx.reply(`${t.t('bot.done', { disclosure: AI_VOICE_DISCLOSURE[session.locale] })}`, {
          reply_markup: resultKeyboard(session.locale, project.url),
        });
        return;
      }

      const jobs = await prisma.dubJob.findFirst({
        where: { projectId: session.projectId },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (!jobs) {
        await ctx.reply(t.t('bot.noActiveJob'));
        return;
      }

      const job = await api.getJob(provisioned.userId, jobs.id);
      await ctx.reply(
        t.t('bot.statusLine', {
          title: session.fileName ?? 'video',
          stage: translateStage(session.locale, job.status),
          percent: job.progress,
        }),
      );
    } catch (error) {
      await ctx.reply(localizedError(error, session.locale));
    }
  }

  // -------------------------------------------------------------------------
  // Errors
  // -------------------------------------------------------------------------

  bot.catch((error) => {
    const { ctx } = error;
    if (error.error instanceof GrammyError) {
      logger.error('telegram api error', {
        chatId: ctx.chat?.id,
        description: error.error.description,
      });
    } else if (error.error instanceof HttpError) {
      logger.error('telegram network error', { chatId: ctx.chat?.id, err: error.error });
    } else {
      logger.error('bot handler error', { chatId: ctx.chat?.id, err: error.error });
    }
  });

  return bot;
}

function isVideoDocument(document: { mime_type?: string; file_name?: string } | undefined): boolean {
  if (!document) return false;
  if (document.mime_type?.startsWith('video/')) return true;
  return /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(document.file_name ?? '');
}

function localizedError(error: unknown, locale: UiLocale): string {
  if (error instanceof AppError) {
    return translateError(locale, error.code, error.details);
  }
  return createTranslator(locale).t('bot.errors.generic');
}
