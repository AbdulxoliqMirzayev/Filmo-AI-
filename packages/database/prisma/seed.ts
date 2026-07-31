import { randomBytes, scryptSync } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { OPENAI_VOICE_PRESETS } from '@filmo/shared';

/**
 * Idempotent seed.
 *
 * Populates the voice catalogue (needed by the wizard) and, outside production,
 * a demo account so a fresh clone has something to sign in with.
 */

const prisma = new PrismaClient();

/** Same scheme as apps/api/src/lib/password.ts — kept in sync deliberately. */
function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

async function seedVoices(): Promise<void> {
  for (const [index, preset] of OPENAI_VOICE_PRESETS.entries()) {
    await prisma.voicePreset.upsert({
      where: { key: preset.id },
      create: {
        key: preset.id,
        provider: preset.provider,
        providerVoiceId: preset.providerVoiceId,
        displayName: preset.displayName,
        timbre: preset.timbre,
        descriptionKey: preset.description,
        sortOrder: index,
        enabled: true,
      },
      update: {
        provider: preset.provider,
        providerVoiceId: preset.providerVoiceId,
        displayName: preset.displayName,
        timbre: preset.timbre,
        descriptionKey: preset.description,
        sortOrder: index,
      },
    });
  }
  console.log(`Seeded ${OPENAI_VOICE_PRESETS.length} voice presets`);
}

async function seedDemoUser(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    console.log('Skipping demo user in production');
    return;
  }

  const email = process.env.SEED_USER_EMAIL ?? 'demo@filmo.ai';
  const password = process.env.SEED_USER_PASSWORD ?? 'filmo-demo-1234';

  const user = await prisma.user.upsert({
    where: { email },
    create: {
      email,
      name: 'Filmo Demo',
      passwordHash: hashPassword(password),
      locale: 'uz',
      defaultTargetLanguage: 'en',
    },
    update: {},
  });

  console.log(`Demo user ready: ${email} / ${password} (id=${user.id})`);
}

async function main(): Promise<void> {
  await seedVoices();
  await seedDemoUser();
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error: unknown) => {
    console.error('Seed failed:', error);
    await prisma.$disconnect();
    process.exit(1);
  });
