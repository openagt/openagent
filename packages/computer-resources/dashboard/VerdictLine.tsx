import { CircleCheck, Info, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@openagt/ui/module'
import type { Verdict } from './calls.js'

/** A share as people say it: `31%`, and never `0%` for something that happened. */
export function percent(share: number): string {
  return share > 0 && share < 0.01 ? 'less than 1%' : `${Math.round(share * 100)}%`
}

/** What the verdict is made of: "In the last 30 days, work had to wait for a free CPU 31% of the time your agents were at work". */
export function reason({ since, cpuShort, memoryShort, short }: Verdict): string {
  const when = since === undefined ? 'In the last 30 days' : `Since ${new Date(since).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`
  // Named only where it counts: what is under 1% is not why.
  const [what, share] = memoryShort < 0.01 ? ['work had to wait for a free CPU', cpuShort] : cpuShort < 0.01 ? ['memory ran short', memoryShort] : ['work had to wait for a free CPU, or memory ran short,', short]
  return `${when}, ${what} ${percent(share as number)} of the time your agents were at work`
}

/** An (i) that says `children` under the pointer, and to a screen reader. */
function More({ children }: { children: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<button type="button" aria-label={children} className="focus-ring ml-1.5 inline-grid size-5 place-items-center rounded-md align-top text-faint-foreground hover:text-foreground" />}>
        <Info className="size-3.5" aria-hidden />
      </TooltipTrigger>
      <TooltipContent className="max-w-80">{children}</TooltipContent>
    </Tooltip>
  )
}

/** Whether this computer is powerful enough for its agents, in one line (Rom's words, #3340), with what it is judged by; at its end, `action`. */
export function VerdictLine({ verdict, action }: { verdict: Verdict; action?: ReactNode }) {
  const Icon = verdict.enough === undefined ? Info : verdict.enough ? CircleCheck : TriangleAlert
  const tone = verdict.enough === undefined ? 'text-faint-foreground' : verdict.enough ? 'text-success' : 'text-warning'
  return (
    <div className="flex items-start gap-3 px-4 py-3 text-sm">
      <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} aria-hidden />
      <div className="min-w-0 flex-1">
        {verdict.enough === undefined ? (
          <p className="text-muted-foreground">
            Still measuring whether the computer is powerful enough
            <More>Known after an hour of your agents at work</More>
          </p>
        ) : verdict.enough ? (
          <p className="font-medium">
            The computer is powerful enough to run your agents
            <More>{reason(verdict)}</More>
          </p>
        ) : (
          <>
            <p className="font-medium">We recommend a more powerful computer</p>
            <p className="mt-1 text-xs text-muted-foreground">{reason(verdict)}</p>
          </>
        )}
      </div>
      {action !== undefined && <div className="-my-1 flex shrink-0 items-center">{action}</div>}
    </div>
  )
}
