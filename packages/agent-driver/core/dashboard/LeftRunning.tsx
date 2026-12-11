import { useRef, useState } from 'react'
import { Globe, Loader2, SquareTerminal } from 'lucide-react'
import {
  ActivityPart,
  EnvironmentRow,
  HoverDetails,
  NO_PROJECT,
  Panel,
  PanelGroup,
  PanelRow,
  PartDescription,
  RunMark,
  StopTask,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  formatAge,
  formatDateTime,
  formatDuration,
  useModuleHost,
  usePolled,
  useProjects,
  type ModuleHost,
  type UiCardProps,
  type UiRunProps,
} from '@openagt/ui/module'
import type { LeftProcess, LeftRun } from '../src/engine/left-running.js'
import { isOld, keptRuns, openAddress, portsSaid, shortCommand } from './left-running.js'
import { server } from './reads.js'

// What sessions leave running on this computer (#2608), shown rather than killed: a server started
// to show a mock lives on after its turn, and a retry waiting in the background keeps its session
// working. On a session's page, its Activity panel's part (`chat.activity`) lists the processes it
// left running (what its agent waits on in the background is the Background tasks' already); the
// Overview's card lists every session's, both kinds, an old one marked. Each with Open, where its
// port can be opened from this browser, and Stop. Deleting a session stops what it left, the only
// stop nobody presses.

/** How often what is left running is looked at again: a look at `/proc`, a few ms. */
const EVERY_MS = 10_000

const NONE: LeftRun[] = []

/**
 * What the sessions left running, or with `agentId` that session's alone, looked at again every
 * {@link EVERY_MS}. What was shown stays until a read says it is gone ({@link keptRuns}): a read
 * still under way or failed changes nothing, and one that could not read a session keeps its rows.
 */
function useLeftRunning(host: ModuleHost, agentId?: string) {
  const shown = useRef<LeftRun[]>(NONE)
  const polled = usePolled<LeftRun[]>(
    async () => keptRuns(shown.current, await server(host).leftRunning(agentId !== undefined ? { agentId } : {})),
    NONE,
    EVERY_MS,
    [agentId],
    { remember: `agent-driver:left:${agentId ?? ''}` },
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
function StopLeft({ agentId, left, onStopped }: { agentId: string; left: LeftProcess; onStopped: () => void }) {
  const host = useModuleHost()
  const [stopping, setStopping] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const press = async () => {
    setStopping(true)
    setRefused(null)
    const said = await server(host)
      .stopLeftRunning({ agentId, pid: left.pid, startTicks: left.startTicks })
      .catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    setStopping(false)
    if (said.ok) onStopped()
    else setRefused(said.error)
  }
  const name = shortCommand(left.command)
  const label = refused !== null ? `Could not stop ${name}: ${refused}` : stopping ? `Stopping ${name}` : `Stop ${name}`
  return (
    <Tooltip>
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

/**
 * What the pointer on a process says of it, in its row's card: its whole command; that it is left
 * running, where it listens or else for how long; then when it started, what with, where it works,
 * where it listens, and a network of its own.
 */
function ProcessDetails({ left }: { left: LeftProcess }) {
  const ports = [...new Set(left.ports.map(port => port.port))]
  return (
    <HoverDetails
      title={left.command}
      mono
      state={{ mark: <RunMark status="running" />, said: `Left running · ${portsSaid(left) ?? formatDuration(Date.now() - Date.parse(left.startedAt))}` }}
      details={[
        { name: 'Started', value: formatDateTime(left.startedAt) },
        left.startedWith !== undefined && { name: 'Started with', value: left.startedWith, mono: true },
        left.cwd !== undefined && { name: 'Folder', value: left.cwd, mono: true },
        ports.length > 0 && { name: ports.length === 1 ? 'Port' : 'Ports', value: ports.join(', ') },
        left.ownNetwork && { name: 'Network', value: 'Its own: its ports cannot be opened from here' },
      ]}
    />
  )
}

/** What the pointer on a background task its agent waits on says of it, in its row's card: its whole command, how long it has run, and what it is for. */
function TaskDetails({ command, description, since }: { command: string; description?: string | undefined; since: string }) {
  return <HoverDetails title={command} mono state={{ mark: <RunMark status="running" />, said: `Running · ${formatDuration(Date.now() - Date.parse(since))}` }} details={[description !== undefined && { name: 'For', value: description }]} />
}


/** A session's Activity part: the processes it left running, each with Open and Stop. Nothing when it left none. */
export function LeftPart({ agentId }: UiRunProps) {
  const host = useModuleHost()
  const { value, reload } = useLeftRunning(host, agentId)
  const processes = value.find(run => run.runId === agentId)?.processes ?? []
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
              <span className="tabular-nums">{formatAge(left.startedAt)}</span>
              <OpenLeft left={left} />
              <StopLeft agentId={agentId} left={left} onStopped={() => void reload()} />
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
function pageProject(run: LeftRun): string {
  return run.projectId ?? NO_PROJECT
}

/**
 * The sessions whose rows the card shows: on the Overview of every project, all of them, those with
 * no project too; with a project picked, that project's.
 */
function shownRuns(runs: readonly LeftRun[], projects: UiCardProps['projects'], registered: number): LeftRun[] {
  if (projects.length >= registered) return [...runs]
  const shown = new Set(projects.map(project => project.id))
  return runs.filter(run => run.projectId !== undefined && shown.has(run.projectId))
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
  const runs = shownRuns(value, projects, registered)
  if (runs.length === 0) return null
  const now = Date.now()
  const count = runs.reduce((sum, run) => sum + run.processes.length + run.waiting.length, 0)
  return (
    <PanelGroup bare title="Left running" count={count}>
      <PartDescription>What sessions keep running on this computer: nothing stops it when a turn ends</PartDescription>
      <Panel>
        {runs.flatMap(run => {
          const projectId = pageProject(run)
          const session = run.title ?? 'A session'
          const href = host.agentHref(projectId, run.runId)
          const onClick = () => host.openAgent(projectId, run.runId)
          const ended = run.endedAt !== undefined ? `ended ${formatAge(run.endedAt)}` : run.status === 'running' ? 'working' : undefined
          return [
            ...run.waiting.map(task => (
              <PanelRow
                key={`${run.runId}:task:${task.id}`}
                state={<SquareTerminal className="size-4 text-muted-foreground" aria-hidden />}
                title={task.command !== undefined ? shortCommand(task.command) : (task.description ?? 'A background task')}
                {...(task.command !== undefined ? { details: <TaskDetails command={task.command} description={task.description} since={task.since} /> } : {})}
                meta={[session, 'its agent waits on it', `since ${formatAge(task.since)}`]}
                href={href}
                onClick={onClick}
                actionsAtRest
                actions={<StopTask projectId={projectId} agentId={run.runId} task={task.id} name={task.description ?? task.command ?? 'the background task'} />}
              />
            )),
            ...run.processes.map(left => {
              const old = isOld(run, left.startedAt, now)
              return (
                <PanelRow
                  key={`${run.runId}:${left.pid}:${left.startTicks}`}
                  className={cn(old && 'text-muted-foreground')}
                  state={left.ports.length > 0 ? <Globe className="size-4 text-muted-foreground" aria-hidden /> : <SquareTerminal className="size-4 text-muted-foreground" aria-hidden />}
                  title={<span className="font-mono text-xs">{shortCommand(left.command)}</span>}
                  details={<ProcessDetails left={left} />}
                  meta={[session, portsSaid(left), `started ${formatAge(left.startedAt)}`, ended]}
                  {...(old ? { before: <OldMark /> } : {})}
                  href={href}
                  onClick={onClick}
                  actionsAtRest
                  actions={
                    <>
                      <OpenLeft left={left} />
                      <StopLeft agentId={run.runId} left={left} onStopped={() => void reload()} />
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
