import {
  forwardRef,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type LabelHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from './cn';

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('surface p-6', className)} {...props} />;
}

export function CardRaised({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('surface-raised p-6', className)} {...props} />;
}

export function Section({
  className,
  id,
  children,
  ...props
}: HTMLAttributes<HTMLElement> & { id?: string }) {
  return (
    <section id={id} className={cn('py-20 sm:py-28', className)} {...props}>
      {children}
    </section>
  );
}

export function SectionHeading({
  title,
  subtitle,
  align = 'center',
  className,
}: {
  title: string;
  subtitle?: string;
  align?: 'center' | 'left';
  className?: string;
}) {
  return (
    <div
      className={cn(
        'mb-12 max-w-2xl',
        align === 'center' ? 'mx-auto text-center' : 'text-left',
        className,
      )}
    >
      <h2 className="text-heading-lg font-semibold text-ink-50">{title}</h2>
      {subtitle ? <p className="mt-4 text-base leading-relaxed text-ink-300">{subtitle}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warn' | 'danger' | 'accent';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-ink-800 text-ink-300 border-ink-700',
  brand: 'bg-brand-500/15 text-brand-200 border-brand-500/30',
  accent: 'bg-accent-500/15 text-accent-200 border-accent-500/30',
  success: 'bg-success-500/15 text-success-400 border-success-500/30',
  warn: 'bg-warn-500/15 text-warn-300 border-warn-500/30',
  danger: 'bg-danger-500/15 text-danger-400 border-danger-500/30',
};

export function Badge({
  tone = 'neutral',
  className,
  children,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1',
        'text-xs font-medium leading-none',
        BADGE_TONES[tone],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

/**
 * Capability badge.
 *
 * This is the component that keeps the product honest: wherever a language
 * appears, its real status appears with it. `experimental` is always amber and
 * always says so, and is never quietly rendered as if it were supported.
 */
export function CapabilityBadge({
  status,
  label,
  className,
}: {
  status: 'supported' | 'experimental' | 'disabled';
  label: string;
  className?: string;
}) {
  const tone: BadgeTone =
    status === 'supported' ? 'success' : status === 'experimental' ? 'warn' : 'neutral';
  return (
    <Badge tone={tone} className={className}>
      {status === 'experimental' ? <span aria-hidden="true">!</span> : null}
      {label}
    </Badge>
  );
}

// ---------------------------------------------------------------------------
// Form controls
// ---------------------------------------------------------------------------

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label className={cn('mb-2 block text-sm font-medium text-ink-200', className)} {...props} />
  );
}

const FIELD_BASE =
  'w-full rounded-xl border border-ink-700 bg-ink-900/80 px-4 text-ink-100 ' +
  'placeholder:text-ink-500 transition-colors duration-200 ' +
  'hover:border-ink-600 focus:border-brand-500 ' +
  'disabled:cursor-not-allowed disabled:opacity-50 ' +
  'aria-[invalid=true]:border-danger-500';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return <input ref={ref} className={cn(FIELD_BASE, 'h-11', className)} {...props} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return <textarea ref={ref} className={cn(FIELD_BASE, 'min-h-24 py-3', className)} {...props} />;
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, children, ...props }, ref) {
    return (
      <select ref={ref} className={cn(FIELD_BASE, 'h-11 pr-10', className)} {...props}>
        {children}
      </select>
    );
  },
);

export function FieldError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    // `role="alert"` so screen readers announce the error the moment it appears.
    <p role="alert" className="mt-2 text-sm text-danger-400">
      {children}
    </p>
  );
}

export function Checkbox({
  label,
  description,
  className,
  id,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; description?: ReactNode }) {
  return (
    <div className={cn('flex gap-3', className)}>
      <input
        id={id}
        type="checkbox"
        className={cn(
          'mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded-md border border-ink-600',
          'bg-ink-900 accent-brand-500 transition-colors',
          'checked:border-brand-500 disabled:cursor-not-allowed disabled:opacity-50',
        )}
        {...props}
      />
      <label htmlFor={id} className="cursor-pointer text-sm leading-relaxed text-ink-200">
        {label}
        {description ? <span className="mt-1 block text-xs text-ink-400">{description}</span> : null}
      </label>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

export function ProgressBar({
  value,
  label,
  className,
}: {
  value: number;
  label?: string;
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, value));
  return (
    <div
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn('h-2.5 w-full overflow-hidden rounded-full bg-ink-800', className)}
    >
      <div
        className="h-full rounded-full bg-brand-gradient transition-[width] duration-700 ease-smooth"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn('relative overflow-hidden rounded-xl bg-ink-800/70', className)}
      {...props}
    >
      <div className="absolute inset-0 -translate-x-full animate-shimmer bg-gradient-to-r from-transparent via-ink-700/40 to-transparent" />
    </div>
  );
}

export type AlertTone = 'info' | 'warn' | 'danger' | 'success';

const ALERT_TONES: Record<AlertTone, string> = {
  info: 'border-brand-500/30 bg-brand-500/10 text-brand-100',
  warn: 'border-warn-500/30 bg-warn-500/10 text-warn-100',
  danger: 'border-danger-500/30 bg-danger-500/10 text-danger-100',
  success: 'border-success-500/30 bg-success-500/10 text-success-100',
};

export function Alert({
  tone = 'info',
  title,
  children,
  className,
}: {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('rounded-2xl border p-4 text-sm leading-relaxed', ALERT_TONES[tone], className)}
    >
      {title ? <p className="mb-1 font-semibold">{title}</p> : null}
      {children}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('surface flex flex-col items-center px-6 py-16 text-center', className)}>
      {icon ? <div className="mb-5 text-ink-500">{icon}</div> : null}
      <h3 className="text-lg font-semibold text-ink-100">{title}</h3>
      {description ? <p className="mt-2 max-w-sm text-sm text-ink-400">{description}</p> : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  );
}

/** Palette used to colour speaker chips consistently across the app. */
export const SPEAKER_COLORS = [
  'bg-brand-500/20 text-brand-200 border-brand-500/40',
  'bg-accent-500/20 text-accent-200 border-accent-500/40',
  'bg-success-500/20 text-success-400 border-success-500/40',
  'bg-warn-500/20 text-warn-300 border-warn-500/40',
  'bg-danger-500/20 text-danger-400 border-danger-500/40',
  'bg-ink-700 text-ink-200 border-ink-600',
] as const;

export function SpeakerChip({
  label,
  colorIndex,
  className,
}: {
  label: string;
  colorIndex: number;
  className?: string;
}) {
  const tone = SPEAKER_COLORS[colorIndex % SPEAKER_COLORS.length] ?? SPEAKER_COLORS[0];
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-lg border px-2 py-0.5 font-mono text-xs',
        tone,
        className,
      )}
    >
      {label}
    </span>
    );
}
