import { useRef, useState } from 'react'
import { Globe, Loader2, SquareTerminal } from 'lucide-react'
import {
  HoverDetails,
  NO_PROJECT,
  Panel,
  PanelGroup,
  PanelRow,
  PartDescription,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  formatAge,
  formatDateTime,
  useModuleHost,
  usePolled,
  useProjects,
  type ModuleHost,
  type UiCardProps,
} from '@openagt/ui/module'
import { ActivityPart, EnvironmentRow, sessionSaid, type UiSessionProps } from '@openagt/sessions/parts'
import { StopTask } from './pages/components/StopTask.js'
import type { LeftProcess, LeftSession } from '../src/engine/left-running.js'
import { isOld, keptSessions, openAddress, portsSaid, shortCommand } from './left-running.js'
import { server } from './reads.js'

// What sessions leave running on this computer (#2608), shown rather than killed: a server started
// to show a mock lives on after its turn, and a retry waiting in the background keeps its session
// working. On a session's page, its Activity panel's part (`chat.part` at `activity`) lists the processes it
// left running (what its agent waits on in the background is the Background tasks' already); the
// Overview's card lists every session's, both kinds, an old one marked. Each with Open, where its
// port can be opened from this browser, and Stop. Deleting a session stops what it left, the only
// stop nobody presses.

/** How often what is left running is looked at again: a look at `/proc`, a few ms. */
const EVERY_MS = 10_000

const NONE: LeftSession[] = []

/**
 * What the sessions left running, or with `sessionId` that session's alone, looked at again every
 * {@link EVERY_MS}. What was shown stays until a read says it is gone ({@link keptSessions}): a read
 * still under way or failed changes nothing, and one that could not read a session keeps its rows.
 */
function useLeftRunning(host: ModuleHost, sessionId?: string) {
  const shown = useRef<LeftSession[]>(NONE)
  const polled = usePolled<LeftSession[]>(
    async () => keptSessions(shown.current, await server(host).leftRunning(sessionId !== undefined ? { sessionId } : {})),
    NONE,
    EVERY_MS,
    [sessionId],
    { remember: `sessions:left:${sessionId ?? ''}` },
  )
  shown.current = polled.value
  return polled
}

/** Its Open: the server's page in a new tab, where this browser can reach it. */
function OpenLeft({ left }: { left: LeftProcess }) {
  const address = openAddress(left, globalThis.location ?? { protocol: 'http:', hostname: 'localhost' })
  if (address === undefined) return null
  return (
    <a href={address} target="_blank" rel="noreferrer" onClick={event => event.stopPropagation()} className="focus-ring shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-foreground/10 hover:text-foreground">
      Open
    </a>
  )
}

/** Its Stop: SIGTERM, then SIGKILL after a few seconds, to that process and what it leads; a spinner until the list no longer has it. */
function StopLeft({ sessionId, left, onStopped }: { sessionId: string; left: LeftProcess; onStopped: () => void }) {
  const host = useModuleHost()
  const [stopping, setStopping] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const press = async () => {
    setStopping(true)
    setRefused(null)
    const said = await server(host)
      .stopLeftRunning({ sessionId, pid: left.pid, startTicks: left.startTicks })
      .catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    setStopping(false)
    if (said.ok) onStopped()
    else setRefused(said.error)
  }
  const name = shortCommand(left.command)
  const label = refused !== null ? `Could not stop ${name}: ${refused}` : stopping ? `Stopping ${name}` : `Stop ${name}`
  return (
    <Tooltip>
      {/* Said beside it, not by its colour alone; why, in its tooltip. */}
      {refused !== null && <span role="alert" className="shrink-0 text-xs text-danger">Not stopped</span>}
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-disabled={stopping || undefined}
            onClick={event => {
              event.stopPropagation()
              event.preventDefault()
              if (!stopping) void press()
            }}
            className={cn('focus-ring inline-grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground aria-disabled:pointer-events-none', refused !== null && 'text-danger')}
          />
        }
      >
        {stopping ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <span aria-hidden className="size-[11px] rounded-[3px] bg-current" />}
      </TooltipTrigger>
      <TooltipContent className="max-w-80 wrap-anywhere">{refused !== null ? label : stopping ? 'Stopping…' : 'Stop'}</TooltipContent>
    </Tooltip>
  )
}

/** What the pointer on a process says of it, in its row's card: its whole command, then when it started, what with, where it works, where it listens. */
function ProcessDetails({ left }: { left: LeftProcess }) {
  const ports = [...new Set(left.ports.map(port => port.port))]
  return (
    <HoverDetails
      command={left.command}
      details={[
        { name: 'Started', value: formatDateTime(left.startedAt) },
        left.startedWith !== undefined && { name: 'Started with', value: left.startedWith, mono: true },
        left.cwd !== undefined && { name: 'Folder', value: left.cwd, mono: true },
        ports.length > 0 && { name: ports.length === 1 ? 'Port' : 'Ports', value: ports.join(', ') },
        left.ownNetwork && { name: 'Network', value: "Its own, so you can't open its ports in your browser" },
      ]}
    />
  )
}


/** A session's Activity part: the processes it left running, each with Open and Stop. Nothing when it left none. */
export function LeftPart({ sessionId }: UiSessionProps) {
  const host = useModuleHost()
  const { value, reload } = useLeftRunning(host, sessionId)
  const processes = value.find(session => session.sessionId === sessionId)?.processes ?? []
  if (processes.length === 0) return null
  return (
    <ActivityPart name="Left running">
      {processes.map(left => (
        <EnvironmentRow
          key={`${left.pid}:${left.startTicks}`}
          icon={left.ports.length > 0 ? Globe : SquareTerminal}
          details={<ProcessDetails left={left} />}
          end={
            <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
              {portsSaid(left) !== undefined && <span>{portsSaid(left)}</span>}
              {portsSaid(left) !== undefined && <span aria-hidden>·</span>}
              <span className="tabular-nums">{formatAge(left.startedAt)}</span>
              <OpenLeft left={left} />
              <StopLeft sessionId={sessionId} left={left} onStopped={() => void reload()} />
            </span>
          }
        >
          <span className="font-mono text-xs">{shortCommand(left.command)}</span>
        </EnvironmentRow>
      ))}
    </ActivityPart>
  )
}

/** The project a session's page is in, for its link: its project's, the sessions' for one with no project. */
function pageProject(session: LeftSession): string {
  return session.projectId ?? NO_PROJECT
}

/**
 * The sessions whose rows the card shows: on the Overview of every project, all of them, those with
 * no project too; with a project picked, that project's.
 */
function shownSessions(sessions: readonly LeftSession[], projects: UiCardProps['projects'], registered: number): LeftSession[] {
  if (projects.length >= registered) return [...sessions]
  const shown = new Set(projects.map(project => project.id))
  return sessions.filter(session => session.projectId !== undefined && shown.has(session.projectId))
}

/** "Old": muted, with a word saying so. Never stopped for it. */
function OldMark() {
  return <span className="rounded-sm bg-muted px-1 text-[11px] leading-4 font-medium text-muted-foreground">old</span>
}

/**
 * The Overview's card: everything the sessions left running on this computer, by session, newest
 * first, each row opening its session; a process with Open and Stop, the work an agent waits on in
 * the background with its ■. Drawn only when something is left.
 */
export function LeftRunningCard({ projects }: UiCardProps) {
  const host = useModuleHost()
  const registered = useProjects().length
  const { value, reload } = useLeftRunning(host)
  const sessions = shownSessions(value, projects, registered)
  if (sessions.length === 0) return null
  const now = Date.now()
  const count = sessions.reduce((sum, session) => sum + session.processes.length + session.waiting.length, 0)
  return (
    <PanelGroup bare title="Left running" count={count}>
      <PartDescription>Commands and servers that sessions left running. Stop the ones you no longer need.</PartDescription>
      <Panel>
        {sessions.flatMap(session => {
          const projectId = pageProject(session)
          const name = session.title ?? 'A session'
          const href = host.sessionHref(projectId, session.sessionId)
          const onClick = () => host.openSession(projectId, session.sessionId)
          const ended = session.endedAt !== undefined ? `ended ${formatAge(session.endedAt)}` : session.status === 'running' ? sessionSaid(session.status) : undefined
          return [
            ...session.waiting.map(task => (
              <PanelRow
                key={`${session.sessionId}:task:${task.id}`}
                state={<SquareTerminal className="size-4 text-muted-foreground" aria-hidden />}
                title={task.command !== undefined ? shortCommand(task.command) : (task.description ?? 'A background task')}
                {...(task.command !== undefined ? { details: <HoverDetails command={task.command} details={[task.description !== undefined && { name: 'For', value: task.description }]} /> } : {})}
                meta={[name, 'its agent waits on it', `since ${formatAge(task.since)}`]}
                href={href}
                onClick={onClick}
                actions={<StopTask projectId={projectId} sessionId={session.sessionId} task={task.id} name={task.description ?? task.command ?? 'the background task'} />}
              />
            )),
            ...session.processes.map(left => {
              const old = isOld(session, left.startedAt, now)
              return (
                <PanelRow
                  key={`${session.sessionId}:${left.pid}:${left.startTicks}`}
                  className={cn(old && 'text-muted-foreground')}
                  state={left.ports.length > 0 ? <Globe className="size-4 text-muted-foreground" aria-hidden /> : <SquareTerminal className="size-4 text-muted-foreground" aria-hidden />}
                  title={<span className="font-mono text-xs">{shortCommand(left.command)}</span>}
                  details={<ProcessDetails left={left} />}
                  meta={[name, portsSaid(left), `started ${formatAge(left.startedAt)}`, ended]}
                  {...(old ? { before: <OldMark /> } : {})}
                  href={href}
                  onClick={onClick}
                  actions={
                    <>
                      <OpenLeft left={left} />
                      <StopLeft sessionId={session.sessionId} left={left} onStopped={() => void reload()} />
                    </>
                  }
                />
              )
            }),
          ]
        })}
      </Panel>
    </PanelGroup>
  )
}
