import type { By, KeptImage } from '@openagt/hooks'
import type { ReactNode } from 'react'
import { Check, ChevronRight, CircleStop, LoaderCircle } from 'lucide-react'
import { actWords } from '../../src/client.js'
import { formatClock, formatElapsed } from '../lib/format-date.js'
import type { RowWords } from '../lib/row-words.js'
import { restartEnded, restartLine, type RestartStop } from '../lib/restart-stop.js'
import { useNow } from '../lib/use-now.js'
import { CallImages, OpenChevron } from './ToolCalls.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'

// The chat's lines that are no message: a rule where the session stopped, a row in the chat's own
// words, a live screen's row, a finished turn's line, and the lines of the turn going on.

/**
 * Where the agent was stopped: a rule across the chat with the word in it, and who pressed Stop when
 * that is not the session's person. Who stopped it and when, whoever that was, on hover.
 */
export function StoppedRule({ by, hover }: { by?: By | undefined; hover?: string | undefined }) {
  return <ChatRule words={actWords('Stopped', by)} hover={hover} icon={<CircleStop aria-hidden className="size-3.5 opacity-70" />} />
}

/**
 * Where OpenAgent stopped the session to start again, for an update or a restart alone: the rule of a
 * person's Stop, who and when on hover, and one small line under it, turning while OpenAgent is
 * away, a green check once the session went on. What the stop ended is that line's hover.
 */
export function RestartRule({ stop, hover }: { stop: RestartStop; hover: string | undefined }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <StoppedRule hover={hover} />
      <div {...(stop.wentOn ? {} : { role: 'status' })} className="flex justify-center font-sans text-xs text-muted-foreground">
        <Hovered hover={restartEnded(stop)} className="flex items-center gap-1.5">
          {stop.wentOn ? <Check aria-hidden className="size-3.5 text-success" /> : <LoaderCircle aria-hidden className="size-3.5 animate-spin" />}
          {restartLine(stop)}
        </Hovered>
      </div>
    </div>
  )
}

/** Who stopped the session and when, as its log says, for the hover of its stop: "Stopped by Suleiman, 3:12 AM". None when the log says neither. */
export function stoppedHover(by: By | undefined, at: string | undefined): string | undefined {
  if (by === undefined && at === undefined) return undefined
  return at !== undefined ? `${actWords('Stopped', by)}, ${formatClock(at)}` : actWords('Stopped', by)
}

/** `children` in a span, and `hover` under the pointer, when there is one. */
export function Hovered({ hover, className, children }: { hover: string | undefined; className: string; children: ReactNode }) {
  if (hover === undefined) return <span className={className}>{children}</span>
  return (
    <Tooltip>
      <TooltipTrigger render={<span className={className} />}>{children}</TooltipTrigger>
      <TooltipContent>{hover}</TooltipContent>
    </Tooltip>
  )
}

/** A rule across the chat with a few words in it: where the session was stopped, or went on; `hover`, more of it under the pointer. */
export function ChatRule({ words, icon, hover, className = '' }: { words: string; icon?: ReactNode; hover?: string | undefined; className?: string }) {
  const said = (
    <>
      {icon}
      {words}
    </>
  )
  return (
    <div className={`flex min-w-0 flex-1 items-center gap-3 font-sans text-xs text-muted-foreground ${className}`}>
      <span className="h-px flex-1 bg-border" />
      <Hovered hover={hover} className="flex items-center gap-1.5">
        {said}
      </Hovered>
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

/**
 * A row the chat says in its own words (row-words.ts): what happened in grey, and the thing it
 * happened to beside it, in the page's own colour — a branch, a pull request's number, when a
 * quota comes back. The first half wraps, since a log line is a sentence; the second is one line,
 * since it is a name. A failure paints the whole row, so the thing beside it is not lit against
 * the red.
 */
export function RowLine({ words, tone, hover }: { words: RowWords; tone: string; hover?: string | undefined }) {
  const { said, thing, href, detail } = words
  const lit = tone === '' ? 'text-foreground' : tone
  const saidClass = `min-w-0 whitespace-pre-wrap break-words ${tone || 'text-muted-foreground'}`
  return (
    <div className="min-w-0 flex-1 font-sans text-sm">
      <div className="flex min-w-0 items-baseline gap-1.5">
        <Hovered hover={hover} className={saidClass}>
          {said}
        </Hovered>
        {thing !== undefined &&
          (href !== undefined ? (
            <a href={href} target="_blank" rel="noreferrer" className={`min-w-0 shrink-0 truncate hover:underline ${lit}`}>
              {thing}
            </a>
          ) : (
            <span className={`min-w-0 truncate ${lit}`}>{thing}</span>
          ))}
      </div>
      {detail !== undefined && <div className={`mt-0.5 whitespace-pre-wrap break-words opacity-80 ${tone || 'text-muted-foreground'}`}>{detail}</div>}
    </div>
  )
}

/**
 * A screen's row: the one line the package wrote, whole, in the chat's own words rather than the
 * log's — it is a thing to press, not a line of output, and the chat knows nothing of what the
 * screen is beyond that line. Live, it opens the pane that shows the screen. Once the screen has
 * gone the same line stays, unpressable and quiet, saying where the agent had been looking. It is
 * one line whatever it says: an address can be three hundred characters, and the row is read at a
 * glance.
 */
export function ScreenRow({ label, onOpen }: { label: string; onOpen?: (() => void) | undefined }) {
  if (!onOpen) return <div className="min-w-0 flex-1 truncate font-sans text-sm text-muted-foreground">{label}</div>
  return (
    <button type="button" onClick={onOpen} className="group/screen flex min-w-0 flex-1 items-center gap-1.5 text-left font-sans text-sm text-foreground">
      <span className="min-w-0 truncate group-hover/screen:underline">{label}</span>
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}

/**
 * A finished turn's line, under its prompt, as T3 Code's: how long the agent worked. A click opens
 * the turn: the steps it took and what it wrote on the way. Under the pointer, it says when the turn ended.
 * Folded, the line holds the images its steps read or made, small at its end, as the steps' own rows do.
 */
export function FoldLine({ ms, continued, open, endedAt, images, onToggle }: { ms: number | undefined; /** The part began at a message sent while the agent worked. */ continued: boolean; open: boolean; endedAt: string | undefined; images: readonly KeptImage[]; onToggle: () => void }) {
  return (
    <div className="group/fold flex min-w-0 flex-1 items-center border-b border-foreground/5 pb-2 font-sans text-sm text-muted-foreground">
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex items-center gap-1 rounded-sm hover:text-foreground">
        {ms !== undefined ? `${continued ? 'Continued' : 'Worked'} for ${formatElapsed(ms)}` : continued ? 'Continued' : 'Worked'}
        <OpenChevron open={open} className="size-3.5 opacity-70" />
      </button>
      <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        {endedAt !== undefined && (
          <Hovered hover={new Date(endedAt).toLocaleString()} className="hidden text-xs tabular-nums group-focus-within/fold:inline group-hover/fold:inline">
            {formatClock(endedAt)}
          </Hovered>
        )}
        {!open && <CallImages images={images} />}
      </span>
    </div>
  )
}

/** The line under the prompt of the turn going on, as T3 Code has one: "Working for 31s", counting. Once the turn ends its place is the fold's line. */
export function WorkingLine({ since }: { since: string }) {
  const now = useNow(true)
  return <div className="flex min-w-0 flex-1 items-center border-b border-foreground/5 pb-2 font-sans text-sm text-muted-foreground tabular-nums">Working for {formatElapsed(now - Date.parse(since))}</div>
}

/** The chat's last row from the moment Stop is pressed until the turn has ended, in place of what the agent does or waits on; who pressed it when that is not the session's person. */
export function StoppingLine({ by }: { by?: By | undefined }) {
  return (
    <div role="status" className="flex min-h-6 min-w-0 flex-1 items-center gap-1.5 py-0.5 font-sans text-sm text-muted-foreground">
      <CircleStop aria-hidden className="mr-1 ml-0.5 size-4 shrink-0 opacity-70" />
      <span className="live-shine min-w-0 truncate">{actWords('Stop pressed', by)}, stopping…</span>
    </div>
  )
}
