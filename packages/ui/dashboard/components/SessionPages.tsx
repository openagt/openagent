import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import type { ProjectSummary } from '../../src/index.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { agentLabel, awaitingName } from '../lib/agent-label.js'
import { useNamesRuns, useRunCalls } from '../lib/agents.js'
import { CallDetailsOf } from '../lib/call-details.js'
import { backgroundWait } from '../lib/session-log.js'
import type { OnStarted, StartedRun } from '../lib/started-from.js'
import { callSubagents } from '../lib/subagents.js'
import { useContextFiles } from '../lib/use-context-files.js'
import { DaemonDown } from '../lib/use-daemon-health.js'
import { useLiveEvents } from '../lib/use-live-events.js'
import { useRun } from '../lib/use-run.js'
import { AgentView } from './AgentView.js'
import { BackgroundTasksPane } from './BackgroundTasksPane.js'
import { NotFound } from './NotFound.js'
import { PageMain } from './PageMain.js'
import { PaneLayout, PanesProvider } from './Panes.js'
import { ProjectHome } from './ProjectHome.js'
import { SubagentsPanel } from './SubagentsPanel.js'
import { Checkout, RunCalls } from './ToolCalls.js'

/** What a session's page tells the shell of the session it shows, for the tab's name and what stands around the page. */
export interface ShownSession {
  projectId: string
  agentId: string
  /** What the session is called, in its heading and in the tab; none while its name is on its way. */
  label: string | undefined
  /** A read has the session. */
  listed: boolean
  /** The session is not there: it was deleted, or never was on this computer. */
  gone: boolean
}

/**
 * The pages of sessions, each with its panes beside it (Panes): a project's "New agent session" page
 * (ProjectHome), and one session's own (AgentView), live or finished — the same frame either way
 * (#1026). Everything they show of sessions is read here: the session, its live events, the files
 * its message box points at. The shell says which page, and what was started from this browser tab.
 */
export function SessionPages({
  projectId,
  agentId,
  project,
  projectName,
  projects,
  started,
  asked,
  onStarted,
  onContinued,
  onDeleted,
  onShown,
  onNew,
  newHref,
  onBack,
}: {
  /** The project, or `SESSIONS_ID` for a session with none. */
  projectId: string
  /** The session shown; none on the "New agent session" page. */
  agentId: string | null
  project: ProjectSummary | undefined
  /** The project's name as it is listed; none for a session with no project. */
  projectName: string | null
  projects: ProjectSummary[]
  /** The run this browser tab started last. */
  started: StartedRun
  /** Bumped each time a new session is asked for: what was picked on the page for the last one goes. */
  asked: number
  onStarted: OnStarted
  /** A message, or an answer to its question, continued the ended session `agentId`. */
  onContinued: (projectId: string, agentId: string, intent: string) => void
  onDeleted: (projectId: string, agentId: string) => void
  onShown: (session: ShownSession) => void
  /** Open the "New agent session" page of a project, or of none (`SESSIONS_ID`). */
  onNew: (projectId: string) => void
  /** Where `onNew` goes for this page's project: a link's address. */
  newHref: string
  /** A phone's back arrow in a session's top bar: to the page shown before. */
  onBack: () => void
}) {
  const namesRuns = useNamesRuns()
  const { files, contextSet } = useContextFiles(projectId, agentId, asked)
  const justStarted = agentId !== null && agentId === started.id
  const { run, reload, state } = useRun(projectId, agentId, justStarted)
  // Started from this page, or continued: its record says so next, and is read without waiting for a poll.
  const startedAt = useRef(started.at)
  useEffect(() => {
    if (startedAt.current === started.at) return
    startedAt.current = started.at
    reload()
  }, [started.at, reload])

  // The live feed of the session on the page; with none there is no feed.
  const { events, window: eventsWindow, loadOlder, loadingOlder, lost, writing, thinking, replayed } = useLiveEvents(projectId, agentId)
  // The run's feed says it ended before the poll of it does: read it now, so its page stops
  // reading as running (and its handoff is read) without waiting up to a poll for it. Only an end
  // that comes after what the feed replays: the page of a run that ended before it was opened read
  // the run as it opened, and it said so already.
  const lastEnd = events.filter(e => e.kind === 'end').at(-1)
  const endReplayed = useRef<{ replayed: boolean; end: unknown }>({ replayed: false, end: undefined })
  useEffect(() => {
    const seen = endReplayed.current
    if (!replayed) endReplayed.current = { replayed: false, end: undefined }
    else if (!seen.replayed) endReplayed.current = { replayed: true, end: lastEnd }
    else if (lastEnd !== undefined && lastEnd !== seen.end) {
      seen.end = lastEnd
      reload()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastEnd, replayed])

  // A session with no record once it was read: it was deleted, or never was here. The run
  // just started is exempt only until a read has had it, the beat before its card lands.
  const gone = agentId !== null && run === null && state === 'fresh' && (!justStarted || started.listed === true)
  // What a listed session's page is called: nothing while its name is on its way.
  const label = run !== null && !awaitingName(run, namesRuns) ? agentLabel(run) : undefined
  const listed = run !== null
  // Before the page is painted: the shell's part around it is drawn with it, never a frame later.
  useLayoutEffect(() => {
    if (agentId !== null) onShown({ projectId, agentId, label, listed, gone })
    // `onShown` is a fresh closure each render; what is said is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, agentId, label, listed, gone])

  // Whether the run's coding agent started subagents, and what it leaves running in the
  // background now: they have the side panel's Background tasks tab, which says how many run.
  const subagents = useMemo(() => callSubagents(events), [events])
  const background = useMemo(() => (run?.status === 'running' ? (backgroundWait(events) ?? []) : []), [events, run?.status])
  const tasksRunning = subagents.filter(one => one.status === 'working').length + background.length
  const counts = useMemo(() => (tasksRunning > 0 ? { background: <span className="text-warning">{`${tasksRunning} running`}</span> } : undefined), [tasksRunning])
  // How the calls of its coding agent read, in that pane's transcripts as in its chat.
  const runCalls = useRunCalls(run?.driver)
  // While OpenAgent is not answering, its banner says all of it: that the stream is lost would only repeat one part.
  const down = useContext(DaemonDown)

  if (gone)
    return (
      <PageMain>
        <NotFound
          title="No such session"
          detail="No session of this project has this address. It may have been deleted, or the link may be from another computer."
          actionLabel="Back to the project"
          href={newHref}
          onAction={() => onNew(projectId)}
        />
      </PageMain>
    )
  return (
    <PanesProvider
      projectId={projectId}
      agentId={agentId}
      // A session with no project has the files and changes of its copies of repositories beside
      // it, and the "New agent session" page with no project none.
      enabled={projectId !== SESSIONS_ID || agentId !== null}
      files={files}
      context={contextSet.context}
      toggleContext={contextSet.toggle}
      activity={events.length}
      // What the run leaves running in the background and its subagents, when it has any.
      background={
        agentId !== null && (subagents.length > 0 || background.length > 0) ? (
          <BackgroundTasksPane
            projectId={projectId}
            agentId={agentId}
            background={background}
            subagents={
              subagents.length > 0 ? (
                <RunCalls.Provider value={runCalls}>
                  <Checkout.Provider value={run?.workspace}>
                    <CallDetailsOf projectId={projectId} agentId={agentId}>
                      <SubagentsPanel projectId={projectId} agentId={agentId} events={events} live={run?.status === 'running'} />
                    </CallDetailsOf>
                  </Checkout.Provider>
                </RunCalls.Provider>
              ) : undefined
            }
          />
        ) : undefined
      }
      {...(counts ? { counts } : {})}
    >
      <PaneLayout>
        <PageMain>
          {agentId === null ? (
            <ProjectHome
              projectId={projectId}
              projectName={projectName}
              onAgentStarted={(intent, startedId, runsOn, picks) => onStarted(projectId, intent, startedId, runsOn, picks)}
              files={files}
              context={contextSet.context}
              addContext={contextSet.add}
              removeContext={contextSet.remove}
              toggleContext={contextSet.toggle}
              errors={project?.errors}
              projects={projects}
              onPickProject={onNew}
            />
          ) : (
            // Live and finished are the same view (#1026): only `live` changes, so an agent ending swaps
            // what the bar, feed and composer say without remounting any of them.
            <AgentView
              projectId={projectId}
              agentId={agentId}
              events={events}
              before={eventsWindow}
              onOlder={loadOlder}
              loadingOlder={loadingOlder}
              projectName={projectName}
              files={files}
              lost={lost && !down}
              writing={writing}
              thinking={thinking}
              replayed={replayed}
              startedWith={justStarted ? started.intent : undefined}
              picks={justStarted ? started.picks : undefined}
              // Bound to this page's session: a send's answer that lands once another session is shown speaks of this one.
              onContinued={intent => onContinued(projectId, agentId, intent)}
              contextSet={contextSet}
              onBack={onBack}
              {...(run !== null
                ? { live: run.status === 'running', card: run, label, naming: awaitingName(run, namesRuns), target: run.target, onDeleted: () => onDeleted(projectId, run.id) }
                : // Not read: either the run just started (its card lands a beat later) or one not read
                  // yet, where whether the agent runs is not known.
                  { live: justStarted ? true : null, label: namesRuns ? undefined : (justStarted && started.intent) || undefined, naming: justStarted && namesRuns, startedOn: justStarted ? started.runsOn : undefined })}
            />
          )}
        </PageMain>
      </PaneLayout>
    </PanesProvider>
  )
}
