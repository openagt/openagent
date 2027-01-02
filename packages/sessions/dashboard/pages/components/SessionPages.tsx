import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { OpenAgentDownContext, NotFound, PageMain, SESSIONS_ID, type UiSessionPagesProps } from '@openagt/ui/module/sessions'
import { sessionLabel, awaitingName, useNamesSessions, useSession, useSessionCalls } from '@openagt/sessions/parts'
import { CallDetailsOf } from '../lib/call-details.js'
import { backgroundWait } from '../lib/session-log.js'
import { callSubagents } from '../lib/subagents.js'
import { useContextFiles } from '../lib/use-context-files.js'
import { useLiveEvents } from '../lib/use-live-events.js'
import { SessionView } from './SessionView.js'
import { BackgroundTasksPane } from './BackgroundTasksPane.js'
import { PaneLayout, PanesProvider } from './Panes.js'
import { ProjectHome } from './ProjectHome.js'
import { SubagentsPanel } from './SubagentsPanel.js'
import { CopyPath, SessionCalls } from './ToolCalls.js'

/**
 * The pages of sessions, each with its panes beside it (Panes): a project's "New agent session" page
 * (ProjectHome), and one session's own (SessionView), live or finished — the same frame either way
 * (#1026). Everything they show of sessions is read here: the session, its live events, the files
 * its message box points at. The shell says which page, and what was started from this browser tab.
 */
export function SessionPages({
  projectId,
  sessionId,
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
}: UiSessionPagesProps) {
  const namesSessions = useNamesSessions()
  const { files, contextSet } = useContextFiles(projectId, sessionId, asked)
  const justStarted = sessionId !== null && sessionId === started.id
  const { session, reload, state } = useSession(projectId, sessionId, justStarted)
  // Started from this page, or continued: its record says so next, and is read without waiting for a poll.
  const startedAt = useRef(started.at)
  useEffect(() => {
    if (startedAt.current === started.at) return
    startedAt.current = started.at
    reload()
  }, [started.at, reload])

  // The live feed of the session on the page; with none there is no feed.
  const { events, window: eventsWindow, loadOlder, loadingOlder, lost, writing, thinking, replayed } = useLiveEvents(projectId, sessionId)
  // The session's feed says it ended before the poll of it does: read it now, so its page stops
  // reading as running (and its handoff is read) without waiting up to a poll for it. Only an end
  // that comes after what the feed replays: the page of a session that ended before it was opened read
  // the session as it opened, and it said so already.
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

  // A session with no record once it was read: it was deleted, or never was here. The session
  // just started is exempt only until a read has had it, the beat before its card lands.
  const gone = sessionId !== null && session === null && state === 'fresh' && (!justStarted || started.listed === true)
  // What a listed session's page is called: nothing while its name is on its way.
  const label = session !== null && !awaitingName(session, namesSessions) ? sessionLabel(session) : undefined
  const listed = session !== null
  // Before the page is painted: the shell's part around it is drawn with it, never a frame later.
  useLayoutEffect(() => {
    if (sessionId !== null) onShown({ projectId, sessionId, label, listed, gone })
    // `onShown` is a fresh closure each render; what is said is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, sessionId, label, listed, gone])

  // Whether the session's agent provider started subagents, and what it leaves running in the
  // background now: they have the side panel's Background tasks tab, which says how many session.
  const subagents = useMemo(() => callSubagents(events), [events])
  const background = useMemo(() => (session?.status === 'running' ? (backgroundWait(events) ?? []) : []), [events, session?.status])
  const tasksRunning = subagents.filter(one => one.status === 'working').length + background.length
  const counts = useMemo(() => (tasksRunning > 0 ? { background: <span className="text-warning">{`${tasksRunning} running`}</span> } : undefined), [tasksRunning])
  // How the calls of its agent provider read, in that pane's transcripts as in its chat.
  const sessionCalls = useSessionCalls(session?.driver)
  // While OpenAgent is not answering, its banner says all of it: that the stream is lost would only repeat one part.
  const down = useContext(OpenAgentDownContext)

  if (gone)
    return (
      <PageMain>
        <NotFound
          title="No such session"
          detail="It may have been deleted, or the link may be from another computer."
          actionLabel="Back to the project"
          href={newHref}
          onAction={() => onNew(projectId)}
        />
      </PageMain>
    )
  return (
    <PanesProvider
      projectId={projectId}
      sessionId={sessionId}
      // A session with no project has the files and changes of its copies of repositories beside
      // it, and the "New agent session" page with no project none.
      enabled={projectId !== SESSIONS_ID || sessionId !== null}
      files={files}
      context={contextSet.context}
      toggleContext={contextSet.toggle}
      activity={events.length}
      // What the session leaves running in the background and its subagents, when it has any.
      background={
        sessionId !== null && (subagents.length > 0 || background.length > 0) ? (
          <BackgroundTasksPane
            projectId={projectId}
            sessionId={sessionId}
            background={background}
            subagents={
              subagents.length > 0 ? (
                <SessionCalls.Provider value={sessionCalls}>
                  <CopyPath.Provider value={session?.workspace}>
                    <CallDetailsOf projectId={projectId} sessionId={sessionId}>
                      <SubagentsPanel projectId={projectId} sessionId={sessionId} events={events} live={session?.status === 'running'} />
                    </CallDetailsOf>
                  </CopyPath.Provider>
                </SessionCalls.Provider>
              ) : undefined
            }
          />
        ) : undefined
      }
      {...(counts ? { counts } : {})}
    >
      <PaneLayout>
        <PageMain>
          {sessionId === null ? (
            <ProjectHome
              projectId={projectId}
              projectName={projectName}
              onSessionStarted={(intent, startedId, picks) => onStarted(projectId, intent, startedId, picks)}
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
            <SessionView
              projectId={projectId}
              sessionId={sessionId}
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
              onContinued={intent => onContinued(projectId, sessionId, intent)}
              contextSet={contextSet}
              onBack={onBack}
              {...(session !== null
                ? { live: session.status === 'running', card: session, label, naming: awaitingName(session, namesSessions), onDeleted: () => onDeleted(projectId, session.id) }
                : // Not read: either the session just started (its card lands a beat later) or one not read
                  // yet, where whether the agent runs is not known.
                  { live: justStarted ? true : null, label: namesSessions ? undefined : (justStarted && started.intent) || undefined, naming: justStarted && namesSessions })}
            />
          )}
        </PageMain>
      </PaneLayout>
    </PanesProvider>
  )
}
