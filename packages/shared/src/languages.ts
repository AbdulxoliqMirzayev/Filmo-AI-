/**
 * Language registry.
 *
 * Two *separate* concepts live here on purpose:
 *
 *  - `UiLocale`      — the language of the interface (web + Telegram). Exactly 3.
 *  - `DubLanguage`   — the language of the speech we transcribe from / dub into.
 *
 * A user may browse the site in Uzbek while dubbing English -> Turkish.
 */

export const UI_LOCALES = ['uz', 'ru', 'en'] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export const DEFAULT_UI_LOCALE: UiLocale = 'uz';

export function isUiLocale(value: unknown): value is UiLocale {
  return typeof value === 'string' && (UI_LOCALES as readonly string[]).includes(value);
}

/**
 * How well a language is supported for a given capability.
 *
 *  - `supported`    — provider officially supports it; safe to advertise.
 *  - `experimental` — technically works but quality/coverage is not guaranteed.
 *                     The UI must say so honestly.
 *  - `disabled`     — not offered.
 */
export const CAPABILITY_STATUSES = ['supported', 'experimental', 'disabled'] as const;
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

export type LanguageCapability = {
  /** BCP-47-ish short code used across the whole product. */
  code: string;
  /** Endonym — shown as-is in every UI locale. */
  nativeName: string;
  englishName: string;
  /** Can we reliably turn speech in this language into text? */
  transcription: CapabilityStatus;
  /** Can we produce a natural TTS voice in this language? */
  tts: CapabilityStatus;
  /** Can the translation model write good prose in this language? */
  translation: CapabilityStatus;
  /**
   * Free-form honesty note, keyed into i18n as
   * `languages.notes.<code>` when present.
   */
  noteKey?: string;
};

/**
 * NOTE ON HONESTY:
 * `uz` TTS is deliberately marked `experimental`. OpenAI does not publish an
 * official quality guarantee for Uzbek speech synthesis, and pretending
 * otherwise would be a product lie. The pipeline still runs for `uz` — the UI
 * simply tells the truth about what to expect.
 */
export const LANGUAGE_CAPABILITIES: readonly LanguageCapability[] = [
  {
    code: 'en',
    nativeName: 'English',
    englishName: 'English',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'ru',
    nativeName: 'Русский',
    englishName: 'Russian',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'uz',
    nativeName: "O'zbekcha",
    englishName: 'Uzbek',
    transcription: 'experimental',
    tts: 'experimental',
    translation: 'supported',
    noteKey: 'uz',
  },
  {
    code: 'tr',
    nativeName: 'Türkçe',
    englishName: 'Turkish',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'es',
    nativeName: 'Español',
    englishName: 'Spanish',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'fr',
    nativeName: 'Français',
    englishName: 'French',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'de',
    nativeName: 'Deutsch',
    englishName: 'German',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'it',
    nativeName: 'Italiano',
    englishName: 'Italian',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'pt',
    nativeName: 'Português',
    englishName: 'Portuguese',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'ar',
    nativeName: 'العربية',
    englishName: 'Arabic',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'hi',
    nativeName: 'हिन्दी',
    englishName: 'Hindi',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'ja',
    nativeName: '日本語',
    englishName: 'Japanese',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'ko',
    nativeName: '한국어',
    englishName: 'Korean',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'zh',
    nativeName: '中文',
    englishName: 'Chinese',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'uk',
    nativeName: 'Українська',
    englishName: 'Ukrainian',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'pl',
    nativeName: 'Polski',
    englishName: 'Polish',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'id',
    nativeName: 'Bahasa Indonesia',
    englishName: 'Indonesian',
    transcription: 'supported',
    tts: 'supported',
    translation: 'supported',
  },
  {
    code: 'az',
    nativeName: 'Azərbaycanca',
    englishName: 'Azerbaijani',
    transcription: 'experimental',
    tts: 'experimental',
    translation: 'supported',
    noteKey: 'turkic',
  },
  {
    code: 'kk',
    nativeName: 'Қазақша',
    englishName: 'Kazakh',
    transcription: 'experimental',
    tts: 'experimental',
    translation: 'supported',
    noteKey: 'turkic',
  },
  {
    code: 'ky',
    nativeName: 'Кыргызча',
    englishName: 'Kyrgyz',
    transcription: 'experimental',
    tts: 'experimental',
    translation: 'experimental',
    noteKey: 'turkic',
  },
  {
    code: 'tg',
    nativeName: 'Тоҷикӣ',
    englishName: 'Tajik',
    transcription: 'experimental',
    tts: 'experimental',
    translation: 'experimental',
    noteKey: 'turkic',
  },
  {
    code: 'tk',
    nativeName: 'Türkmençe',
    englishName: 'Turkmen',
    transcription: 'disabled',
    tts: 'disabled',
    translation: 'experimental',
    noteKey: 'turkic',
  },
] as const;

export type DubLanguage = string;

const BY_CODE = new Map(LANGUAGE_CAPABILITIES.map((l) => [l.code, l]));

export function getLanguage(code: string): LanguageCapability | undefined {
  return BY_CODE.get(code.toLowerCase());
}

/** Languages we can accept as the *source* (spoken) language. */
export function sourceLanguages(): LanguageCapability[] {
  return LANGUAGE_CAPABILITIES.filter((l) => l.transcription !== 'disabled');
}

/** Languages we can dub *into* — needs both TTS and translation. */
export function targetLanguages(): LanguageCapability[] {
  return LANGUAGE_CAPABILITIES.filter((l) => l.tts !== 'disabled' && l.translation !== 'disabled');
}

export type LanguagePairCheck =
  | { ok: true; status: CapabilityStatus; warnings: string[] }
  | { ok: false; reason: 'SOURCE_UNSUPPORTED' | 'TARGET_UNSUPPORTED' | 'UNKNOWN_LANGUAGE' };

/**
 * Resolve the effective capability of a dubbing request.
 * `sourceCode === null` means "auto-detect", which is always allowed.
 *
 * The effective status is the *weakest* status across all involved capabilities:
 * one experimental leg makes the whole job experimental.
 */
export function checkLanguagePair(
  sourceCode: string | null,
  targetCode: string,
): LanguagePairCheck {
  const target = getLanguage(targetCode);
  if (!target) return { ok: false, reason: 'UNKNOWN_LANGUAGE' };
  if (target.tts === 'disabled' || target.translation === 'disabled') {
    return { ok: false, reason: 'TARGET_UNSUPPORTED' };
  }

  const statuses: CapabilityStatus[] = [target.tts, target.translation];
  const warnings: string[] = [];

  if (sourceCode) {
    const source = getLanguage(sourceCode);
    if (!source) return { ok: false, reason: 'UNKNOWN_LANGUAGE' };
    if (source.transcription === 'disabled') return { ok: false, reason: 'SOURCE_UNSUPPORTED' };
    statuses.push(source.transcription);
    if (source.transcription === 'experimental') warnings.push(`source:${source.code}`);
  }

  if (target.tts === 'experimental') warnings.push(`tts:${target.code}`);
  if (target.translation === 'experimental') warnings.push(`translation:${target.code}`);

  const status: CapabilityStatus = statuses.includes('experimental')
    ? 'experimental'
    : 'supported';

  return { ok: true, status, warnings };
}
