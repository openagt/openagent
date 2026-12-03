import { cn } from '../lib/utils.js'
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip.js'

// How full the session's context is, as the small circle Claude Code on the web has under its box:
// a ring that fills as the conversation grows. The reading is the last model call's own (what it
// was given, cached part included, plus what it wrote), not a total of the turn's calls, and the
// window is what the coding agent says of the model, out of its CLI or what its module knows of
// the model's family. Without a window there is no circle: a fullness nobody can measure is worse
// than none. With one and no reading yet the ring is there and
// empty, as Claude Code's is from the session's first frame, rather than appearing mid-turn.

/** A token count as a person reads it, as Claude Code says it: `18.2k`, `184k`, `8.1M`. Every place that says a count says it so. */
export function tokenWords(count: number): string {
  if (count >= 999_500) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 100_000) return `${Math.round(count / 1_000)}k`
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`
  return String(count)
}

/** How full the context may get before it is said to be nearly full: Claude Code's own ring turns red here. */
export const NEARLY_FULL = 0.9

/** What happens once the context is full, as the coding agents do it: said wherever the context shows nearly full. */
export const WHEN_FULL = 'Nearly full: the agent will summarize the older part of the conversation and carry on.'

/** How full the context is, 0 to 1, and the tokens said for it: never more than the window holds, a reading past it being a window said wrong. */
export function contextPart(used: number, size: number): { part: number; used: number } {
  const shown = Math.min(Math.max(used, 0), size)
  return { part: size > 0 ? shown / size : 0, used: shown }
}

export function ContextCircle({ used: read, size }: { used: number; size: number }) {
  if (!(size > 0)) return null
  const { part, used } = contextPart(read, size)
  // The ring is drawn as one stroked circle whose dash is the filled part: no arc maths, and it
  // fills clockwise from the top (the -90° turn).
  const r = 5
  const circumference = 2 * Math.PI * r
  const left = Math.round((1 - part) * 100)
  const said = `${tokenWords(used)} of ${tokenWords(size)} used · ${left}% of the context left${part >= NEARLY_FULL ? `. ${WHEN_FULL}` : ''}`
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="flex shrink-0 items-center px-1" role="img" aria-label={said} />}>
        <svg viewBox="0 0 14 14" className="size-4" aria-hidden>
          <circle cx="7" cy="7" r={r} fill="none" strokeWidth="2" className="stroke-muted-foreground/30" />
          <circle
            cx="7"
            cy="7"
            r={r}
            fill="none"
            strokeWidth="2"
            strokeDasharray={`${circumference * part} ${circumference}`}
            transform="rotate(-90 7 7)"
            className={cn('transition-[stroke-dasharray] duration-180', part >= NEARLY_FULL ? 'stroke-danger' : part >= 0.75 ? 'stroke-warning' : 'stroke-muted-foreground')}
          />
        </svg>
      </TooltipTrigger>
      <TooltipContent>{said}</TooltipContent>
    </Tooltip>
  )
}
