import { describe, expect, it } from 'vitest';
import { TELEGRAM_LIMITS, telegramSessionDataSchema } from '@filmo/shared';
import { createTranslator } from '@filmo/i18n';
import { CB, consentKeyboard, languageKeyboard, localeKeyboard, progressBar } from '../keyboards.js';
import { resetFlow, type SessionRecord } from '../session.js';

const session = (over: Partial<SessionRecord> = {}): SessionRecord => ({
  telegramUserRowId: 'row-1',
  state: 'IDLE',
  locale: 'uz',
  ...over,
});

describe('session schema', () => {
  it('defaults a brand new session to IDLE in Uzbek', () => {
    const parsed = telegramSessionDataSchema.parse({});
    expect(parsed.state).toBe('IDLE');
    expect(parsed.locale).toBe('uz');
  });

  it('survives an unknown field from an older schema version', () => {
    const parsed = telegramSessionDataSchema.parse({
      state: 'AWAITING_VIDEO',
      locale: 'ru',
      legacyField: 'ignored',
    });
    expect(parsed.state).toBe('AWAITING_VIDEO');
    expect(parsed).not.toHaveProperty('legacyField');
  });

  it('rejects a state that is not part of the flow', () => {
    expect(telegramSessionDataSchema.safeParse({ state: 'DANCING' }).success).toBe(false);
  });

  it('round-trips a full mid-flow session, which is what survives a restart', () => {
    const data = {
      state: 'AWAITING_CONSENT' as const,
      locale: 'en' as const,
      fileId: 'file-123',
      fileName: 'clip.mp4',
      fileSize: 5_000_000,
      sourceLanguage: 'en',
      targetLanguage: 'uz',
      statusMessageId: 42,
      lastProgress: 35,
    };
    expect(telegramSessionDataSchema.parse(data)).toMatchObject(data);
  });
});

describe('flow reset', () => {
  it('clears the job but keeps the interface language', () => {
    const next = resetFlow(
      session({
        state: 'PROCESSING',
        locale: 'ru',
        fileId: 'file-1',
        projectId: 'project-1',
        targetLanguage: 'en',
        statusMessageId: 7,
      }),
    );

    expect(next.state).toBe('AWAITING_VIDEO');
    // The language the user chose must not be thrown away by a reset.
    expect(next.locale).toBe('ru');
    expect(next.fileId).toBeUndefined();
    expect(next.projectId).toBeUndefined();
    expect(next.statusMessageId).toBeUndefined();
  });
});

describe('keyboards', () => {
  it('offers exactly the three interface languages', () => {
    const rows = localeKeyboard().inline_keyboard;
    expect(rows).toHaveLength(3);
    const callbacks = rows.flat().map((button) => (button as { callback_data: string }).callback_data);
    expect(callbacks).toEqual([`${CB.locale}:uz`, `${CB.locale}:ru`, `${CB.locale}:en`]);
  });

  it('puts auto-detect first for the source language', () => {
    const rows = languageKeyboard('source', 'uz', 0).inline_keyboard;
    const first = rows[0]?.[0] as { callback_data: string };
    expect(first.callback_data).toBe(`${CB.sourceLanguage}:auto`);
  });

  it('does not offer auto-detect for the target language', () => {
    const callbacks = languageKeyboard('target', 'uz', 0)
      .inline_keyboard.flat()
      .map((button) => (button as { callback_data?: string }).callback_data);
    expect(callbacks).not.toContain(`${CB.targetLanguage}:auto`);
  });

  it('marks experimental languages so the user is warned before choosing', () => {
    const labels = languageKeyboard('target', 'uz', 0)
      .inline_keyboard.flat()
      .map((button) => (button as { text: string }).text);
    // Uzbek TTS is experimental, so its button must carry the warning glyph.
    expect(labels.some((label) => label.includes("O'zbekcha") && label.includes('⚠'))).toBe(true);
  });

  it('never exceeds the 64-byte callback data limit', () => {
    for (const kind of ['source', 'target'] as const) {
      for (const button of languageKeyboard(kind, 'uz', 0).inline_keyboard.flat()) {
        const data = (button as { callback_data?: string }).callback_data ?? '';
        expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      }
    }
  });

  it('offers an explicit accept and decline for consent', () => {
    const callbacks = consentKeyboard('en')
      .inline_keyboard.flat()
      .map((button) => (button as { callback_data: string }).callback_data);
    expect(callbacks).toEqual([CB.consentAccept, CB.consentDecline]);
  });
});

describe('progress bar', () => {
  it('renders proportionally and clamps out-of-range values', () => {
    expect(progressBar(0, 10)).toBe('░'.repeat(10));
    expect(progressBar(100, 10)).toBe('█'.repeat(10));
    expect(progressBar(50, 10)).toBe(`${'█'.repeat(5)}${'░'.repeat(5)}`);
    expect(progressBar(-20, 10)).toBe('░'.repeat(10));
    expect(progressBar(500, 10)).toBe('█'.repeat(10));
  });

  it('always renders exactly `width` cells', () => {
    for (let percent = 0; percent <= 100; percent += 7) {
      expect([...progressBar(percent, 12)]).toHaveLength(12);
    }
  });
});

describe('telegram limits', () => {
  it('encodes the real Bot API ceilings', () => {
    expect(TELEGRAM_LIMITS.downloadBytes).toBe(20 * 1024 * 1024);
    expect(TELEGRAM_LIMITS.uploadBytes).toBe(50 * 1024 * 1024);
  });

  it('throttles status edits so the bot does not get rate limited', () => {
    expect(TELEGRAM_LIMITS.progressEditIntervalMs).toBeGreaterThanOrEqual(1_000);
  });
});

describe('localisation of the bot flow', () => {
  it('has every flow message in all three languages', () => {
    const keys = [
      'bot.welcome',
      'bot.explain',
      'bot.sendVideo',
      'bot.askSourceLanguage',
      'bot.askTargetLanguage',
      'bot.askConsent',
      'bot.jobCreated',
      'bot.done',
      'bot.help',
      'bot.privacy',
      'bot.errors.notVideo',
      'bot.errors.tooLong',
      'bot.errors.tooLarge',
    ];

    for (const locale of ['uz', 'ru', 'en'] as const) {
      const t = createTranslator(locale);
      for (const key of keys) {
        expect(t.has(key), `${locale} is missing ${key}`).toBe(true);
      }
    }
  });

  it('includes the AI disclosure placeholder in the completion message', () => {
    for (const locale of ['uz', 'ru', 'en'] as const) {
      expect(createTranslator(locale).t('bot.done', { disclosure: 'X' })).toContain('X');
    }
  });
});
