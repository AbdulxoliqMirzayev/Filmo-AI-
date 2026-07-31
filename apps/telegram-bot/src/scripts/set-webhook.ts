import { Bot } from 'grammy';
import { loadEnv } from '@filmo/config';

/**
 * Register (or clear) the Telegram webhook.
 *
 * Run once after deploying:
 *   pnpm --filter @filmo/telegram-bot webhook:set
 *
 * The secret token is what makes the endpoint safe: Telegram sends it on every
 * request and the API rejects anything else, so nobody can post fake updates.
 */
async function main(): Promise<void> {
  const env = loadEnv();

  if (!env.TELEGRAM_BOT_TOKEN) throw new Error('TELEGRAM_BOT_TOKEN is required');

  const bot = new Bot(env.TELEGRAM_BOT_TOKEN);
  await bot.init();

  if (process.argv.includes('--delete')) {
    await bot.api.deleteWebhook({ drop_pending_updates: true });
    console.log(`Webhook removed for @${bot.botInfo.username}`);
    return;
  }

  const url = env.TELEGRAM_WEBHOOK_URL ?? `${env.API_URL}/v1/telegram/webhook`;
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET is required — an unsecured webhook is not acceptable');
  }

  await bot.api.setWebhook(url, {
    secret_token: env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: true,
  });

  const info = await bot.api.getWebhookInfo();
  console.log(`Webhook set for @${bot.botInfo.username}`);
  console.log(`  url: ${info.url}`);
  console.log(`  pending updates: ${info.pending_update_count}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
