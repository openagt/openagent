import { formatAge } from '@openagt/ui/module'
import { List, Row } from './ui/list.js'
import { SessionMark, sessionSaid, sessionState, type ModuleSession } from '@openagt/sessions/parts'
import { holderSession, planSessionFor, workSessionFor } from '../src/module.js'
import { holdingSession } from './lib/holding-session.js'

/** One kind of session on a ticket: the one that wrote its plan, or the one that worked it. */
export interface TicketSession {
  kind: 'plan' | 'work'
  session: ModuleSession
}

/**
 * The sessions behind a ticket, from the project's sessions: the one whose ask named its plan wrote it
 * (the plan file carries no marker), and the one that worked it — asked about its file, or holding
 * its claim now.
 */
export function sessionsOf(sessions: readonly ModuleSession[], ticket: { file: string; lockedBy?: string | undefined }): TicketSession[] {
  const plan = planSessionFor(sessions, ticket.file)
  const work = holderSession(sessions, ticket.lockedBy) ?? workSessionFor(sessions, ticket.file)
  return [...(plan ? [{ kind: 'plan' as const, session: plan }] : []), ...(work && work.id !== plan?.id ? [{ kind: 'work' as const, session: work }] : [])]
}

/** What each kind of session did to the ticket, said under the pointer. */
const DID = { plan: { running: 'Writing its plan', ended: 'Wrote its plan' }, work: { running: 'Working on it', ended: 'Worked on it' } } as const
/** A planning session that ended with no plan beside the ticket wrote none: it was asked for one. */
const ASKED = 'Asked for its plan'

/** The sessions that planned and worked a ticket, each named as the claim names its session, its row a link to it. */
export function TicketSessions({ sessions, planned, hrefOf, onOpen }: { sessions: readonly TicketSession[]; planned: boolean; hrefOf: (sessionId: string) => string; onOpen: (sessionId: string) => void }) {
  if (sessions.length === 0) return null
  return (
    <List>
      {sessions.map(({ kind, session }) => {
        const running = session.status === 'running' || session.status === 'waiting'
        const did = running ? DID[kind].running : kind === 'plan' && !planned ? ASKED : DID[kind].ended
        return (
          <Row
            key={kind}
            leading={<SessionMark status={sessionState(session).state} />}
            title={<span title={`${did}: ${sessionSaid(session.status)}`}>{holdingSession(session)?.name ?? session.id}</span>}
            meta={<span className="tabular-nums">{formatAge(session.endedAt ?? session.startedAt).replace(/ ago$/, '')}</span>}
            href={hrefOf(session.id)}
            onClick={() => onOpen(session.id)}
          />
        )
      })}
    </List>
  )
}
