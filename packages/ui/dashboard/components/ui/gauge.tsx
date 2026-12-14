import { cn } from '../../lib/utils.js'

/**
 * A small ring, filled as far as the share in use, the share inside it, its name under it; amber
 * near full, red at it. With no share known it is empty, with a dash: no number it cannot back.
 * `busy`, with no share: it is being read, an arc turning round the empty ring where the dash would be.
 */
export function GaugeFace({ label, share, busy = false }: { label: string; share: number | undefined; busy?: boolean }) {
  const r = 12
  const around = 2 * Math.PI * r
  // Whole class names, as the stylesheet's build finds them in the source.
  const tone = share === undefined ? { ring: '', text: 'text-muted-foreground' } : share >= 95 ? { ring: 'stroke-danger', text: 'text-danger' } : share >= 80 ? { ring: 'stroke-warning', text: 'text-warning' } : { ring: 'stroke-success', text: 'text-foreground' }
  return (
    <>
      <span className="relative size-8">
        <svg viewBox="0 0 32 32" className={cn('size-8', share === undefined && busy && 'animate-spin motion-reduce:animate-none')} aria-hidden>
          <circle cx="16" cy="16" r={r} fill="none" strokeWidth="3" className="stroke-muted-foreground/15" />
          {share === undefined && busy && <circle data-busy cx="16" cy="16" r={r} fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${around / 4} ${around}`} className="stroke-muted-foreground/60" />}
          {share !== undefined && <circle cx="16" cy="16" r={r} fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(around * Math.min(share, 100)) / 100} ${around}`} transform="rotate(-90 16 16)" className={cn('transition-[stroke-dasharray] duration-180', tone.ring)} />}
        </svg>
        {/* Three digits ("100") a step smaller, so they stay inside the ring. */}
        <span className={cn('absolute inset-0 flex items-center justify-center leading-none font-medium tracking-tight tabular-nums', share !== undefined && share >= 100 ? 'text-[11px] tracking-tighter' : 'text-xs', tone.text)}>{share ?? (busy ? '' : '–')}</span>
      </span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </>
  )
}
