/**
 * Filmo AI design system — Tailwind preset.
 *
 * ---------------------------------------------------------------------------
 * DESIGN DIRECTION
 * ---------------------------------------------------------------------------
 * No reference image was present in the repository when this was built, so the
 * system below is an original "cinematic AI" direction:
 *
 *   - Deep near-black base (`ink`) with a subtle blue cast, like a grading
 *     suite rather than pure #000 — pure black crushes shadows on OLED and
 *     makes elevation impossible to read.
 *   - A violet -> cyan accent ramp (`brand`/`accent`) for the "signal"
 *     colour: it reads as AI/technology without the overused pure-blue.
 *   - Warm amber (`warn`) reserved EXCLUSIVELY for the experimental-capability
 *     badge, so "this may not be great" always looks the same everywhere.
 *   - Generous radii (16–28px) and soft, wide shadows for the premium feel.
 *   - Type scale tuned for a dense dashboard AND a marketing hero.
 *
 * To adopt a real reference design later, replace the `brand`, `accent` and
 * `ink` ramps here and nothing else — every component reads from these tokens.
 * See docs/design-system.md.
 */

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        ink: {
          50: '#f5f6fa',
          100: '#e6e8f0',
          200: '#c7cbdd',
          300: '#9aa1bd',
          400: '#6b7396',
          500: '#4a5175',
          600: '#343a58',
          700: '#242942',
          800: '#171b2e',
          900: '#0f1220',
          950: '#080a14',
        },
        brand: {
          50: '#f3f0ff',
          100: '#e9e3ff',
          200: '#d5caff',
          300: '#b8a4ff',
          400: '#9873ff',
          500: '#7c45f5',
          600: '#6b2ee0',
          700: '#5a21bd',
          800: '#4a1d9a',
          900: '#3e1c7d',
          950: '#250f52',
        },
        accent: {
          50: '#ecfeff',
          100: '#cff9fe',
          200: '#a5f1fc',
          300: '#67e5f9',
          400: '#22cfee',
          500: '#06b0d4',
          600: '#088caf',
          700: '#0e708e',
          800: '#155b74',
          900: '#164c62',
          950: '#083144',
        },
        warn: {
          100: '#fef3c7',
          300: '#fcd34d',
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
          900: '#78350f',
        },
        danger: {
          100: '#fee2e2',
          400: '#f87171',
          500: '#ef4444',
          600: '#dc2626',
          900: '#7f1d1d',
        },
        success: {
          100: '#d1fae5',
          400: '#34d399',
          500: '#10b981',
          600: '#059669',
          900: '#064e3b',
        },
      },
      fontFamily: {
        sans: [
          'var(--font-sans)',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        'display-lg': ['clamp(2.75rem, 6vw, 4.5rem)', { lineHeight: '1.04', letterSpacing: '-0.03em' }],
        display: ['clamp(2.25rem, 4.5vw, 3.5rem)', { lineHeight: '1.08', letterSpacing: '-0.025em' }],
        'heading-lg': ['clamp(1.75rem, 3vw, 2.5rem)', { lineHeight: '1.15', letterSpacing: '-0.02em' }],
        heading: ['clamp(1.375rem, 2vw, 1.75rem)', { lineHeight: '1.25', letterSpacing: '-0.015em' }],
      },
      borderRadius: {
        xl: '0.875rem',
        '2xl': '1.125rem',
        '3xl': '1.5rem',
        '4xl': '1.75rem',
      },
      boxShadow: {
        // Wide, low-opacity shadows — elevation without a visible "box".
        soft: '0 1px 2px rgba(8, 10, 20, 0.4), 0 8px 24px -12px rgba(8, 10, 20, 0.6)',
        lifted: '0 2px 4px rgba(8, 10, 20, 0.3), 0 24px 48px -20px rgba(8, 10, 20, 0.75)',
        glow: '0 0 0 1px rgba(124, 69, 245, 0.28), 0 12px 48px -16px rgba(124, 69, 245, 0.55)',
        'glow-accent': '0 0 0 1px rgba(34, 207, 238, 0.28), 0 12px 48px -16px rgba(34, 207, 238, 0.45)',
      },
      backgroundImage: {
        'brand-gradient': 'linear-gradient(135deg, #7c45f5 0%, #22cfee 100%)',
        'brand-gradient-soft':
          'linear-gradient(135deg, rgba(124,69,245,0.16) 0%, rgba(34,207,238,0.12) 100%)',
        'hero-glow':
          'radial-gradient(60% 55% at 50% 0%, rgba(124,69,245,0.28) 0%, rgba(8,10,20,0) 70%)',
        'grid-lines':
          'linear-gradient(to right, rgba(154,161,189,0.07) 1px, transparent 1px), linear-gradient(to bottom, rgba(154,161,189,0.07) 1px, transparent 1px)',
      },
      backgroundSize: {
        grid: '48px 48px',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(12px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        'pulse-ring': {
          '0%': { transform: 'scale(0.9)', opacity: '0.7' },
          '70%': { transform: 'scale(1.25)', opacity: '0' },
          '100%': { transform: 'scale(1.25)', opacity: '0' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.5s cubic-bezier(0.16, 1, 0.3, 1) both',
        shimmer: 'shimmer 1.6s infinite',
        'pulse-ring': 'pulse-ring 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
      },
      transitionTimingFunction: {
        smooth: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
    },
  },
  plugins: [],
};
