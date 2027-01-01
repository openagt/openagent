import { cn } from '../../lib/utils.js'

/** How much of a usage limit is left, a whole number 0-100, of how much of it is used: what every bar, ring and word of a usage limit shows (#3230). */
export function usageLeft(percentUsed: number): number {
  return 100 - Math.round(Math.min(Math.max(percentUsed, 0), 100))
}

/** A usage limit's colours by how much of it is left: green, amber from 20% left, red from 5%, where what is gone is reddish too. Whole class names, as the stylesheet's build finds them in the source. */
export function usageTone(left: number): { bar: string; barTrack: string; ring: string; ringTrack: string; text: string } {
  if (left <= 5) return { bar: 'bg-danger', barTrack: 'bg-danger/20', ring: 'stroke-danger', ringTrack: 'stroke-danger/25', text: 'text-danger' }
  const track = { barTrack: 'bg-foreground/10', ringTrack: 'stroke-muted-foreground/20' }
  if (left <= 20) return { ...track, bar: 'bg-warning', ring: 'stroke-warning', text: 'text-warning' }
  return { ...track, bar: 'bg-success', ring: 'stroke-success', text: 'text-foreground' }
}

/** What is left of a usage limit as a ring the size of the icon before a word, and in its place: before an account's name (#2674, #3229). The part left, clockwise from the top, its ends flat: round ones reach into what is gone, and 91% left looked full (#3412). */
export function UsageDot({ left }: { left: number }) {
  const around = 2 * Math.PI * 5
  const tone = usageTone(left)
  const circle = { cx: 7, cy: 7, r: 5, fill: 'none', strokeWidth: 2 }
  return (
    <svg data-usage-left={left} viewBox="0 0 14 14" className="size-3.5 shrink-0" aria-hidden>
      <circle {...circle} className={tone.ringTrack} />
      <circle {...circle} strokeDasharray={`${(around * left) / 100} ${around}`} transform="rotate(-90 7 7)" className={cn('transition-[stroke-dasharray] duration-180', tone.ring)} />
    </svg>
  )
}
