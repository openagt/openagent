import { Moon } from 'lucide-react'
import {
  formatDateTime,
  formatDuration,
  Panel,
  PanelGroup,
  PanelNote,
  PanelRow,
  PanelShape,
  PartDescription,
  Skeleton,
  Slot,
  useModuleHost,
  useProjectLabel,
  useSessionsAt,
  type ReadState,
} from '@openagt/ui/module'
import type { SessionDoing } from '../src/in-dashboard/log/doing.js'
import { awaitingName, SessionMark, useAgents, useNamesSessions, type AgentOffered, sessionName } from '@openagt/sessions/parts'
import { goingOnWords } from './pages/lib/tool-calls.js'
import { useAtWork, type ActiveSession } from './use-at-work.js'
import { useSessionsDoing } from './use-doing.js'

// The Overview's At work card (#1139): the sessions working right now, a row each, the whole row a
// link straight into that session. A row names the session as the sidebar does; under it where it runs
// and the step it is at, as its chat's live line says it, where this computer can read it; at its
// end how long it has worked, its start on hover. The card's name says they work, so no row says it again. Finished
// sessions live in the sidebar's session list, so a second copy here says nothing new.

/** The card: what works in the picked project, or everywhere. */
export function AtWork() {
  const { projectId: scope } = useSessionsAt()
  const { active, state } = useAtWork()
  // A session with no project is at work in each project it has a copy of too, as their sidebars list it.
  const working = active.filter(session => scope === null || session.projectId === scope || session.under?.some(project => project.id === scope))
  const doing = useSessionsDoing(working)
  return <AtWorkPanel working={working} state={state} namesSessions={useNamesSessions()} doing={doing} agentProviders={useAgents()} projectsNamed={scope === null} />
}

/** The same, given what works and what each is doing. */
export function AtWorkPanel({
  working,
  state,
  namesSessions,
  doing = {},
  agentProviders,
  projectsNamed = true,
}: {
  /** The agents at work; none says so in one line. */
  working: ActiveSession[]
  /** What is known of the agents: until they are read the part waits, not saying that none is at work. */
  state: ReadState
  /** Whether sessions are given a short name, which a row waits for as the sidebar's does. */
  namesSessions: boolean
  /** What each is doing now, by `${projectId}/${sessionId}`: a session with no entry says nothing of it. */
  doing?: Record<string, SessionDoing>
  /** The agent providers, whose words for their calls say a session's step; none read yet, a step is said in the tool's own name. */
  agentProviders?: readonly AgentOffered[] | undefined
  /** The sessions may be of several projects: each row names its own. */
  projectsNamed?: boolean
}) {
  return (
    <PanelGroup bare title="At work">
      <PartDescription>Agents currently working</PartDescription>
      {/* Its rows at the top of a card as tall as the one beside it. */}
      <Slot of={{ state, value: working }} shape={<PanelShape />} className="flex flex-col *:grow">
        {() => (
          <Panel {...(working.length > 0 ? { className: 'content-start' } : {})}>
            {working.length === 0 && <PanelNote icon={Moon}>No agent is at work.</PanelNote>}
            {working.map(session => (
              <SessionRow
                key={`${session.projectId}:${session.sessionId}`}
                session={session}
                naming={awaitingName(session, namesSessions)}
                doing={doingWords(doing[`${session.projectId}/${session.sessionId}`], agentProviders)}
                projectNamed={projectsNamed}
              />
            ))}
          </Panel>
        )}
      </Slot>
    </PanelGroup>
  )
}

/** One session at work: its mark, its name, where it runs and the step it is at, and how long it has worked. */
function SessionRow({ session, naming, doing, projectNamed }: {
  session: ActiveSession
  /** The name is still being made: the row holds its place, as the sidebar's does. */
  naming: boolean
  /** The step it is at, or the last thing it said, on one line. */
  doing: string | undefined
  projectNamed: boolean
}) {
  const host = useModuleHost()
  const label = useProjectLabel()
  return (
    // The session's mark is the hexagon, 14 in the row's 16 place (rulings-5: at least 12 of ink).
    <PanelRow
      state={<SessionMark status="running" />}
      title={
        naming ? (
          <>
            <Skeleton className="my-0.5 h-4 w-2/3" aria-hidden />
            <span className="sr-only">Naming this session</span>
          </>
        ) : (
          activeLabel(session)
        )
      }
      meta={[
        projectNamed && (session.under?.map(project => label(project.id, project.name)).join(', ') || label(session.projectId, session.projectName)),
        // The part that gives way, with its last step: its start shows and its end is cut, so the words before it stay
        // whole. A middle cut left a narrow row only a scrap of the name's middle ("ount-c").
        session.branch && {
          fact: (
            <span className="font-mono" title={session.branch}>
              {session.branch}
            </span>
          ),
          className: 'not-last:shrink',
        },
        doing !== undefined && <span title={doing}>{doing}</span>,
      ]}
      fact={
        <span title={`Started ${formatDateTime(session.startedAt)}`} className="tabular-nums">
          {formatDuration(Date.now() - Date.parse(session.startedAt))}
        </span>
      }
      href={host.sessionHref(session.projectId, session.sessionId)}
      // The session, project and session both, never just the launcher (#1189).
      onClick={() => host.openSession(session.projectId, session.sessionId)}
    />
  )
}

/**
 * What a session is doing, in a row's words: the call it is at as its chat's live line says it ("Running
 * the web tests", "Reading AGENTS.md"), else the last thing it said.
 */
function doingWords(doing: SessionDoing | undefined, agents: readonly AgentOffered[] | undefined): string | undefined {
  if (doing?.step === undefined) return doing?.doing
  return goingOnWords(agents?.find(agent => agent.id === doing.driver)?.calls, doing.step)
}

// A working session's one-liner: what the sidebar shows for it (`sessionName`); its project is the last resort.
function activeLabel(a: ActiveSession): string {
  return sessionName(a) ?? (a.scope?.trim() || a.projectName)
}
