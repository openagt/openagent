import { formatAge } from '@openagt/ui/module'
import { List, Row } from './ui/list.js'
import { SessionMark, sessionSaid, sessionState, type ModuleAgent } from '@openagt/sessions/parts'
import { holderAgent, planAgentFor, workAgentFor } from '../src/module.js'
import { holdingSession } from './lib/holding-session.js'

/** One kind of session on a ticket: the one that wrote its plan, or the one that worked it. */
export interface TicketSession {
  kind: 'plan' | 'work'
  agent: ModuleAgent
}

/**
 * The sessions behind a ticket, from the project's sessions: the one whose ask named its plan wrote it
 * (the plan file carries no marker), and the one that worked it — asked about its file, or holding
 * its claim now.
 */
export function sessionsOf(agents: readonly ModuleAgent[], ticket: { file: string; lockedBy?: string | undefined }): TicketSession[] {
  const plan = planAgentFor(agents, ticket.file)
  const work = holderAgent(agents, ticket.lockedBy) ?? workAgentFor(agents, ticket.file)
  return [...(plan ? [{ kind: 'plan' as const, agent: plan }] : []), ...(work && work.id !== plan?.id ? [{ kind: 'work' as const, agent: work }] : [])]
}

/** What each kind of session did to the ticket, said under the pointer. */
const DID = { plan: { running: 'Writing its plan', ended: 'Wrote its plan' }, work: { running: 'Working on it', ended: 'Worked on it' } } as const
/** A planning session that ended with no plan beside the ticket wrote none: it was asked for one. */
const ASKED = 'Asked for its plan'

/** The sessions that planned and worked a ticket, each named as the claim names its session, its row a link to it. */
export function TicketSessions({ sessions, planned, hrefOf, onOpen }: { sessions: readonly TicketSession[]; planned: boolean; hrefOf: (agentId: string) => string; onOpen: (agentId: string) => void }) {
  if (sessions.length === 0) return null
  return (
    <List>
      {sessions.map(({ kind, agent }) => {
        const running = agent.status === 'running' || agent.status === 'waiting'
        const did = running ? DID[kind].running : kind === 'plan' && !planned ? ASKED : DID[kind].ended
        return (
          <Row
            key={kind}
            leading={<SessionMark status={sessionState(agent).state} />}
            title={<span title={`${did}: ${sessionSaid(agent.status)}`}>{holdingSession(agent)?.name ?? agent.id}</span>}
            meta={<span className="tabular-nums">{formatAge(agent.endedAt ?? agent.startedAt).replace(/ ago$/, '')}</span>}
            href={hrefOf(agent.id)}
            onClick={() => onOpen(agent.id)}
          />
        )
      })}
    </List>
  )
}
