# Design system

## The reference image

**No reference design image was present in the repository when this was built.**
Rather than stopping, an original "cinematic AI" direction was created. This
document explains it and, more usefully, explains how to replace it with a real
reference later.

### Replacing it with a reference design

Everything reads from tokens in `packages/ui/tailwind-preset.js`. To adopt a new
visual direction:

1. Put the reference image at `docs/assets/reference.png`.
2. Extract its palette and map it onto three ramps:
   - `ink` — the surface/background ramp, darkest at `950`;
   - `brand` — the primary accent;
   - `accent` — the secondary accent used in gradients.
3. Adjust `borderRadius`, `boxShadow` and `backgroundImage.brand-gradient`.
4. Rebuild. Nothing else needs touching — no component hardcodes a colour.

Leave `warn` alone unless you have a strong reason: it is reserved for the
experimental-capability badge, and reusing it elsewhere weakens that signal.

---

## Direction

Deep, slightly blue near-black; a violet→cyan accent ramp; generous radii; wide,
soft shadows.

**Why not pure `#000`?** It crushes shadows on OLED and makes elevation
impossible to read. `ink-950` (`#080a14`) keeps a colour cast that lets surfaces
stack visibly.

**Why violet→cyan?** It reads as AI/technology without landing on the
overused pure blue, and both ends hold enough contrast against `ink-950` for
body text.

---

## Tokens

### Colour

| Ramp | Role |
|---|---|
| `ink-50…950` | Surfaces and text. `950` page, `900` cards, `800` borders, `100–300` text. |
| `brand-*` | Primary accent, gradient start, focus rings. |
| `accent-*` | Secondary accent, gradient end. |
| `success-*` | Completed states, `supported` capability. |
| `warn-*` | **Reserved** for `experimental` capability and overflow warnings. |
| `danger-*` | Failures and destructive actions. |

### Type

Fluid, `clamp()`-based, so no breakpoint jumps:

| Token | Range |
|---|---|
| `text-display-lg` | 2.75rem → 4.5rem (hero) |
| `text-display` | 2.25rem → 3.5rem |
| `text-heading-lg` | 1.75rem → 2.5rem (section headings) |
| `text-heading` | 1.375rem → 1.75rem |

Numbers, timestamps, language codes and speaker labels use `font-mono` so
columns align and `00:04 → 00:07` stays readable.

### Elevation

| Token | Use |
|---|---|
| `shadow-soft` | Resting cards |
| `shadow-lifted` | Modals, the hero preview |
| `shadow-glow` | Primary buttons |

### Motion

`ease-smooth` = `cubic-bezier(0.16, 1, 0.3, 1)` — fast out, gentle settle.
`animate-fade-up` staggers hero elements by 60 ms.

**All of it is disabled under `prefers-reduced-motion`** (see
`packages/ui/src/styles.css`). A cinematic site is exactly the kind that causes
problems for people with vestibular disorders.

---

## Components

`packages/ui/src/` — an accessible, hand-written primitive set in the spirit of
shadcn/ui, without the CLI dependency:

`Button` · `Card` / `CardRaised` · `Section` / `SectionHeading` · `Badge` ·
`CapabilityBadge` · `Input` / `Textarea` / `Select` / `Label` / `Checkbox` ·
`FieldError` · `ProgressBar` · `Skeleton` · `Alert` · `EmptyState` ·
`SpeakerChip`

### CapabilityBadge

The component that keeps the product honest. Wherever a language appears, its
real status appears with it: `supported` green, `experimental` amber with a
warning glyph, `disabled` grey. It is used in the marketing table, the wizard,
the result page and (as a `⚠` on the button label) the Telegram keyboard.

### SpeakerChip

Colour is derived from a hash of the speaker id, so `SPEAKER_00` is the same
colour in the transcript, the speaker list and the preview — no coordination
needed between components.

---

## Accessibility

Non-negotiables, all implemented:

- **Focus is never removed.** `:focus-visible` restyles it as a brand ring with
  an offset; it is visible on every interactive element.
- **Skip link** to `#main` is the first tab stop on every page.
- **Reduced motion** honoured globally.
- **Progress** uses a real `role="progressbar"` with `aria-valuenow` plus a
  localised `aria-label`.
- **Errors** use `role="alert"` so they are announced when they appear.
- **Wizard steps** carry `aria-current="step"`.
- **FAQ** uses native `<details>` — keyboard and screen-reader accessible with
  no JavaScript, and it still works if hydration fails.
- **Wide content scrolls inside its own container**; the page body never scrolls
  horizontally (asserted by an E2E test at 360 px).
- **Pinch-zoom is not disabled.**

---

## Responsive rules

Mobile-first. Specific decisions:

- The 11-stage pipeline strip scrolls horizontally with snap points below `lg`
  rather than being crammed into 320 px.
- The language capability table scrolls inside `overflow-x-auto`, never the page.
- The result view stacks the two video players vertically below `lg`.
- Navigation collapses into a disclosure menu that closes on `Escape`.

---

## States

Every async surface implements four states, not one:

| State | Treatment |
|---|---|
| Loading | `Skeleton` at the shape of the real content |
| Empty | `EmptyState` with an action, never a bare "no data" |
| Error | `Alert tone="danger"` with a **localised** message from the error code |
| Success | The content, plus the AI-voice disclosure where a result is shown |
