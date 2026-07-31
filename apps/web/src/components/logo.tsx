/**
 * Filmo AI mark.
 *
 * A film-frame square with a waveform through it — video plus speech, which is
 * literally what the product does. Inline SVG so it inherits the brand gradient
 * and needs no network request.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} role="img" aria-label="Filmo AI">
      <defs>
        <linearGradient id="filmo-logo-gradient" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#7c45f5" />
          <stop offset="100%" stopColor="#22cfee" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="29" height="29" rx="9" fill="url(#filmo-logo-gradient)" />
      {/* Sprocket holes: the "film" half of the idea. */}
      <rect x="5" y="6" width="3" height="3" rx="1" fill="rgba(8,10,20,0.55)" />
      <rect x="5" y="23" width="3" height="3" rx="1" fill="rgba(8,10,20,0.55)" />
      <rect x="24" y="6" width="3" height="3" rx="1" fill="rgba(8,10,20,0.55)" />
      <rect x="24" y="23" width="3" height="3" rx="1" fill="rgba(8,10,20,0.55)" />
      {/* Waveform: the "speech" half. */}
      <g stroke="#080a14" strokeWidth="2.2" strokeLinecap="round" opacity="0.85">
        <line x1="12" y1="12" x2="12" y2="20" />
        <line x1="16" y1="9" x2="16" y2="23" />
        <line x1="20" y1="13" x2="20" y2="19" />
      </g>
    </svg>
  );
}
