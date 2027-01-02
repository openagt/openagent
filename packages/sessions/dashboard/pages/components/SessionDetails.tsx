import { PackageLogo, formatAge, formatDateTime } from '@openagt/ui/module'
import { useNow } from '@openagt/ui/module/sessions'
import { agentOf, modelName, useAgents } from '@openagt/sessions/parts'
import type { SessionEvent } from '../../../src/log/session-event.js'
import type { SessionMeta } from '../../../src/rows/row.js'

// The session-details strip behind "Show details" in the session's menu (always available now, so the
// chevron no longer pops in and out with the git/handoff data). It shows the "about this agent"
// facts the wrapped agent's own chat does not: which agent and model ran it, off the session's card, the
// model by the name its agent gives it ("Opus 5.5" for `opus`),
// and what it has spent so far, added up from the session's record: one usage event per turn the agent provider priced (#322), one
// result per turn it answered. The record keeps no token counts, so none are shown. The git
// branch / changes sit in the bar row right above this, so they are not repeated here. The pull
// request is, because the bar goes once the work is landed and the request would go with it.

/** What the record says the agent spent: the priced turns added up, and the turns it answered. */
function spend(events: SessionEvent[]): { costUsd?: number; turns: number } {
  let costUsd: number | undefined
  let turns = 0
  for (const event of events) {
    if (event.kind === 'usage') costUsd = (costUsd ?? 0) + event.costUsd
    else if (event.kind === 'driver' && event.event.type === 'result') turns++
  }
  return { ...(costUsd !== undefined ? { costUsd } : {}), turns }
}

/** What the strip reads off the session's card: the agent that ran it, the model it ran and when it started. */
export type SessionDetailsCard = Pick<SessionMeta, 'driver' | 'model' | 'effort' | 'contextTokens' | 'contextWindow'> & Partial<Pick<SessionMeta, 'startedAt' | 'contextCap'>>

/** A fact's label and its value; `logo`, an agent's mark, drawn before the value. */
function Fact({ label, value, title, logo }: { label: string; value: string; title?: string; logo?: string | undefined }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="text-muted-foreground/70">{label}</span>
      <span title={title} className="flex items-center gap-1 tabular-nums text-foreground">
        {logo !== undefined && <PackageLogo svg={logo} className="size-3.5" />}
        {value}
      </span>
    </span>
  )
}

/** How long ago the session started, counted on while the strip is open; the moment itself under the pointer. */
function Started({ at }: { at: string }) {
  useNow(true)
  return <Fact label="Started" value={formatAge(at)} title={formatDateTime(at)} />
}

export function SessionDetails({ events, card, pr }: { events: SessionEvent[]; card?: SessionDetailsCard | undefined; pr?: { number: number; url: string; state?: string | undefined } | undefined }) {
  const ran = agentOf(useAgents(), card?.driver)
  const agent = ran?.label ?? card?.driver
  const model = card?.model && modelName(ran, card.model)
  const { costUsd, turns } = spend(events)

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-4 py-2 text-xs">
      {agent && <Fact label="Agent provider" value={agent} logo={ran?.logo} />}
      {model && <Fact label="Model" value={model} />}
      {card?.startedAt && <Started at={card.startedAt} />}
      {costUsd !== undefined && <Fact label="Spent" value={`$${costUsd.toFixed(2)}`} />}
      {turns > 0 && <Fact label="Turns" value={String(turns)} />}
      {pr && (
        <span className="flex items-baseline gap-1.5">
          <span className="text-muted-foreground/70">Pull request</span>
          <a href={pr.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
            #{pr.number}
          </a>
          {pr.state !== undefined && <span className="text-muted-foreground/70">{pr.state.toLowerCase()}</span>}
        </span>
      )}
      {costUsd === undefined && turns === 0 && <span className="text-muted-foreground/70">No spend reported yet</span>}
    </div>
  )
}
