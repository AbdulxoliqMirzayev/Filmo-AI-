import { InlineKeyboard, Keyboard } from 'grammy';
import {
  type LANGUAGE_CAPABILITIES,
  UI_LOCALES,
  sourceLanguages,
  targetLanguages,
  type UiLocale,
} from '@filmo/shared';
import { createTranslator } from '@filmo/i18n';

/**
 * Keyboards.
 *
 * Callback data is namespaced (`lang:uz`, `src:auto`, ...) and kept well under
 * Telegram's 64-byte limit. Language lists are generated from the shared
 * registry, so a language added in one place appears in the bot, the website
 * and the API simultaneously — and a language marked `disabled` disappears from
 * all three at once.
 */

export const CB = {
  locale: 'loc',
  sourceLanguage: 'src',
  targetLanguage: 'tgt',
  consentAccept: 'consent:yes',
  consentDecline: 'consent:no',
  page: 'page',
  noop: 'noop',
} as const;

export function localeKeyboard(): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  const labels: Record<UiLocale, string> = {
    uz: "🇺🇿 O'zbekcha",
    ru: '🇷🇺 Русский',
    en: '🇬🇧 English',
  };
  for (const [index, locale] of UI_LOCALES.entries()) {
    keyboard.text(labels[locale], `${CB.locale}:${locale}`);
    // No `.row()` after the last button: grammY would leave a trailing empty
    // row, which Telegram renders as dead space.
    if (index < UI_LOCALES.length - 1) keyboard.row();
  }
  return keyboard;
}

/** Drop any trailing empty rows left behind by a `.row()` at the end of a loop. */
function trimRows(keyboard: InlineKeyboard): InlineKeyboard {
  while (
    keyboard.inline_keyboard.length > 0 &&
    keyboard.inline_keyboard[keyboard.inline_keyboard.length - 1]?.length === 0
  ) {
    keyboard.inline_keyboard.pop();
  }
  return keyboard;
}

/** Reply keyboard shown persistently under the input field. */
export function mainKeyboard(locale: UiLocale): Keyboard {
  const t = createTranslator(locale);
  return new Keyboard()
    .text(t.t('bot.buttons.sendVideo'))
    .row()
    .text(t.t('bot.buttons.checkStatus'))
    .text(t.t('bot.buttons.newDub'))
    .row()
    .text(t.t('bot.buttons.changeLanguage'))
    .text(t.t('bot.buttons.help'))
    .row()
    .text(t.t('bot.buttons.privacy'))
    .resized()
    .persistent();
}

const PAGE_SIZE = 8;

/**
 * Language picker with paging.
 *
 * Experimental languages are marked with a warning glyph — the user sees the
 * capability status *before* choosing, not after a disappointing result.
 */
export function languageKeyboard(
  kind: 'source' | 'target',
  locale: UiLocale,
  page = 0,
): InlineKeyboard {
  const t = createTranslator(locale);
  const prefix = kind === 'source' ? CB.sourceLanguage : CB.targetLanguage;
  const languages = kind === 'source' ? sourceLanguages() : targetLanguages();

  const keyboard = new InlineKeyboard();

  if (kind === 'source') {
    keyboard.text(t.t('bot.autoDetect'), `${prefix}:auto`).row();
  }

  const start = page * PAGE_SIZE;
  const slice = languages.slice(start, start + PAGE_SIZE);

  for (let i = 0; i < slice.length; i += 2) {
    const left = slice[i];
    const right = slice[i + 1];
    if (left) keyboard.text(languageLabel(left, kind), `${prefix}:${left.code}`);
    if (right) keyboard.text(languageLabel(right, kind), `${prefix}:${right.code}`);
    keyboard.row();
  }

  const totalPages = Math.ceil(languages.length / PAGE_SIZE);
  if (totalPages > 1) {
    if (page > 0) keyboard.text('◀️', `${CB.page}:${kind}:${page - 1}`);
    keyboard.text(`${page + 1}/${totalPages}`, CB.noop);
    if (page < totalPages - 1) keyboard.text('▶️', `${CB.page}:${kind}:${page + 1}`);
    keyboard.row();
  }

  return trimRows(keyboard);
}

function languageLabel(
  language: (typeof LANGUAGE_CAPABILITIES)[number],
  kind: 'source' | 'target',
): string {
  const status = kind === 'source' ? language.transcription : language.tts;
  // The ⚠️ is the honesty marker: it says "this may not be great" up front.
  return status === 'experimental' ? `${language.nativeName} ⚠️` : language.nativeName;
}

export function consentKeyboard(locale: UiLocale): InlineKeyboard {
  const t = createTranslator(locale);
  return new InlineKeyboard()
    .text(t.t('bot.consentAccept'), CB.consentAccept)
    .row()
    .text(t.t('bot.consentDecline'), CB.consentDecline);
}

export function resultKeyboard(locale: UiLocale, downloadUrl?: string): InlineKeyboard {
  const t = createTranslator(locale);
  const keyboard = new InlineKeyboard();
  if (downloadUrl) keyboard.url(t.t('bot.downloadLink'), downloadUrl).row();
  keyboard.text(t.t('bot.buttons.newDub'), `${CB.page}:new:0`);
  return keyboard;
}

/** Unicode progress bar — renders identically on every Telegram client. */
export function progressBar(percent: number, width = 10): string {
  const clamped = Math.min(100, Math.max(0, percent));
  const filled = Math.round((clamped / 100) * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
}
