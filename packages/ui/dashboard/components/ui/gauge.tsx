import { cn } from '../../lib/utils.js'

/** How much of a quota is left, a whole number 0-100, of how much of it is used: what every bar, ring and word of a quota shows (#3230). */
export function quotaLeft(percentUsed: number): number {
  return 100 - Math.round(Math.min(Math.max(percentUsed, 0), 100))
}

/** A quota's colours by how much of it is left: green, amber from 20% left, red from 5%, where what is gone is reddish too. Whole class names, as the stylesheet's build finds them in the source. */
export function quotaTone(left: number): { bar: string; barTrack: string; ring: string; ringTrack: string; text: string } {
  if (left <= 5) return { bar: 'bg-danger', barTrack: 'bg-danger/20', ring: 'stroke-danger', ringTrack: 'stroke-danger/25', text: 'text-danger' }
  const track = { barTrack: 'bg-foreground/10', ringTrack: 'stroke-muted-foreground/20' }
  if (left <= 20) return { ...track, bar: 'bg-warning', ring: 'stroke-warning', text: 'text-warning' }
  return { ...track, bar: 'bg-success', ring: 'stroke-success', text: 'text-foreground' }
}

/** A quota's ring, `box` wide: the part left, clockwise from the top; none left is the track alone, with no dot of a round cap. */
export function QuotaRing({ left, box, r, strokeWidth, className }: { left: number; box: number; r: number; strokeWidth: number; className: string }) {
  const around = 2 * Math.PI * r
  const tone = quotaTone(left)
  const circle = { cx: box / 2, cy: box / 2, r, fill: 'none', strokeWidth }
  return (
    <svg data-quota-left={left} viewBox={`0 0 ${box} ${box}`} className={className} aria-hidden>
      <circle {...circle} className={tone.ringTrack} />
      {left > 0 && <circle {...circle} strokeLinecap="round" strokeDasharray={`${(around * left) / 100} ${around}`} transform={`rotate(-90 ${box / 2} ${box / 2})`} className={cn('transition-[stroke-dasharray] duration-180', tone.ring)} />}
    </svg>
  )
}

/** A quota's ring the size of the icon before a word, and in its place: before an account's name (#2674, #3229). */
export function QuotaDot({ left }: { left: number }) {
  return <QuotaRing left={left} box={14} r={5} strokeWidth={2} className="size-3.5 shrink-0" />
}

/**
 * A small ring, filled as far as the quota left, the percentage inside it, its name under it. With
 * none known it is empty, with a dash: no number it cannot back. `busy`, with none known: it is
 * being read, an arc turning round the empty ring where the dash would be.
 */
export function GaugeFace({ label, left, busy = false }: { label: string; left: number | undefined; busy?: boolean }) {
  const r = 12
  const around = 2 * Math.PI * r
  return (
    <>
      <span className="relative size-8">
        {left !== undefined ? (
          <QuotaRing left={left} box={32} r={r} strokeWidth={3} className="size-8" />
        ) : (
          <svg viewBox="0 0 32 32" className={cn('size-8', busy && 'animate-spin motion-reduce:animate-none')} aria-hidden>
            <circle cx="16" cy="16" r={r} fill="none" strokeWidth="3" className="stroke-muted-foreground/15" />
            {busy && <circle data-busy cx="16" cy="16" r={r} fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${around / 4} ${around}`} className="stroke-muted-foreground/60" />}
          </svg>
        )}
        {/* Three digits ("100") a step smaller, so they stay inside the ring. */}
        <span className={cn('absolute inset-0 flex items-center justify-center leading-none font-medium tracking-tight tabular-nums', left === 100 ? 'text-[11px] tracking-tighter' : 'text-xs', left === undefined ? 'text-muted-foreground' : quotaTone(left).text)}>{left ?? (busy ? '' : '–')}</span>
      </span>
      <span className="text-xs text-muted-foreground">{label}</span>
    </>
  )
}
