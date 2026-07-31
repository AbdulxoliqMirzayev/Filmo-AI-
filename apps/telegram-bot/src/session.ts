import type { PrismaClient } from '@filmo/database';
import {
  telegramSessionDataSchema,
  type TelegramSessionData,
  type UiLocale,
} from '@filmo/shared';

/**
 * Database-backed conversation state.
 *
 * Deliberately NOT grammY's in-memory session: the bot is a Railway service
 * that restarts on every deploy. Keeping state in Postgres means a user who was
 * halfway through choosing a target language does not have to start over
 * because we shipped a fix.
 *
 * Every read is validated with Zod, so a schema change never crashes the bot on
 * an old row — it falls back to a clean default instead.
 */

export type SessionKey = { telegramId: string; chatId: string };

export type SessionRecord = TelegramSessionData & {
  telegramUserRowId: string;
};

export async function loadSession(
  prisma: PrismaClient,
  key: SessionKey,
  fallbackLocale: UiLocale = 'uz',
): Promise<SessionRecord> {
  const telegramUser = await prisma.telegramUser.upsert({
    where: { telegramId: key.telegramId },
    create: { telegramId: key.telegramId, locale: fallbackLocale },
    update: {},
  });

  const session = await prisma.telegramSession.upsert({
    where: {
      telegramUserId_chatId: { telegramUserId: telegramUser.id, chatId: key.chatId },
    },
    create: {
      telegramUserId: telegramUser.id,
      chatId: key.chatId,
      state: 'IDLE',
      data: {},
    },
    update: {},
  });

  const parsed = telegramSessionDataSchema.safeParse({
    ...(typeof session.data === 'object' && session.data !== null ? session.data : {}),
    state: session.state,
    locale: telegramUser.locale,
  });

  const data: TelegramSessionData = parsed.success
    ? parsed.data
    : telegramSessionDataSchema.parse({ state: 'IDLE', locale: fallbackLocale });

  return {
    ...data,
    ...(session.statusMessageId !== null ? { statusMessageId: session.statusMessageId } : {}),
    ...(session.lastProgress !== null ? { lastProgress: session.lastProgress } : {}),
    telegramUserRowId: telegramUser.id,
  };
}

export async function saveSession(
  prisma: PrismaClient,
  key: SessionKey,
  session: SessionRecord,
): Promise<void> {
  const { telegramUserRowId, ...data } = session;

  await prisma.$transaction([
    prisma.telegramUser.update({
      where: { id: telegramUserRowId },
      data: { locale: session.locale },
    }),
    prisma.telegramSession.update({
      where: {
        telegramUserId_chatId: { telegramUserId: telegramUserRowId, chatId: key.chatId },
      },
      data: {
        state: session.state,
        data: JSON.parse(JSON.stringify(data)) as object,
        statusMessageId: session.statusMessageId ?? null,
        lastProgress: session.lastProgress ?? null,
      },
    }),
  ]);
}

/** Reset the flow while keeping the user's chosen interface language. */
export function resetFlow(session: SessionRecord): SessionRecord {
  return {
    telegramUserRowId: session.telegramUserRowId,
    state: 'AWAITING_VIDEO',
    locale: session.locale,
  };
}

export async function updateProfile(
  prisma: PrismaClient,
  telegramId: string,
  profile: { username?: string | undefined; firstName?: string | undefined },
): Promise<void> {
  if (!profile.username && !profile.firstName) return;
  await prisma.telegramUser
    .update({
      where: { telegramId },
      data: {
        ...(profile.username ? { username: profile.username.slice(0, 64) } : {}),
        ...(profile.firstName ? { firstName: profile.firstName.slice(0, 128) } : {}),
      },
    })
    .catch(() => undefined);
}
