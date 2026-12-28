import { Laptop, Moon } from 'lucide-react'
import {
  formatDateTime,
  formatDuration,
  Panel,
  PanelGroup,
  PanelNote,
  PanelRow,
  PanelShape,
  PartDescription,
  runName,
  Skeleton,
  Slot,
  useActiveAgents,
  useModuleHost,
  useProjectLabel,
  useSessionsAt,
  type ActiveAgent,
  type AgentDoing,
  type ReadState,
} from '@openagt/ui/module'
import { awaitingName, RunMark, useAgents, useNamesRuns, type AgentSaid } from '@openagt/sessions/parts'
import { useRunHosts } from './pages/lib/run-hosts.js'
import { goingOnWords } from './pages/lib/tool-calls.js'
import { useRunsDoing } from './use-doing.js'

// The Overview's At work card (#1139): the sessions working right now, a row each, the whole row a
// link straight into that session. A row names the run as the sidebar does; under it where it runs
// and the step it is at, as its chat's live line says it, where this computer can read it; at its
// end how long it has worked, its start on hover. The card's name says they work, so no row says it again. Finished
// sessions live in the sidebar's session list, so a second copy here says nothing new.

/** The card: what works in the picked project, or everywhere. */
export function AtWork() {
  const { projectId: scope } = useSessionsAt()
  const { active, state } = useActiveAgents()
  // A session with no project is at work in each project it has a copy of too, as their sidebars list it.
  const working = active.filter(agent => scope === null || agent.projectId === scope || agent.under?.some(project => project.id === scope))
  const doing = useRunsDoing(working)
  return <AtWorkPanel working={working} state={state} namesRuns={useNamesRuns()} doing={doing} codingAgents={useAgents()} projectsNamed={scope === null} />
}

/** The same, given what works and what each is doing. */
export function AtWorkPanel({
  working,
  state,
  namesRuns,
  doing = {},
  codingAgents,
  projectsNamed = true,
}: {
  /** The agents at work; none says so in one line. */
  working: ActiveAgent[]
  /** What is known of the agents: until they are read the part waits, not saying that none is at work. */
  state: ReadState
  /** Whether runs are given a short name, which a row waits for as the sidebar's does. */
  namesRuns: boolean
  /** What each is doing now, by `${projectId}/${agentId}`: a run with no entry says nothing of it. */
  doing?: Record<string, AgentDoing>
  /** The coding agents, whose words for their calls say a run's step; none read yet, a step is said in the tool's own name. */
  codingAgents?: readonly AgentSaid[] | undefined
  /** The runs may be of several projects: each row names its own. */
  projectsNamed?: boolean
}) {
  return (
    <PanelGroup bare title="At work">
      <PartDescription>Agents currently working</PartDescription>
      {/* As tall as the card beside it: its sentence in the middle, its rows at the top. */}
      <Slot of={{ state, value: working }} shape={<PanelShape />} className="flex flex-col *:grow">
        {() => (
          <Panel {...(working.length > 0 ? { className: 'content-start' } : {})}>
            {working.length === 0 && <PanelNote icon={Moon}>No agent is at work.</PanelNote>}
            {working.map(agent => (
              <RunRow
                key={`${agent.projectId}:${agent.agentId}`}
                agent={agent}
                naming={awaitingName(agent, namesRuns)}
                doing={doingWords(doing[`${agent.projectId}/${agent.agentId}`], codingAgents)}
                projectNamed={projectsNamed}
              />
            ))}
          </Panel>
        )}
      </Slot>
    </PanelGroup>
  )
}

/** One run at work: its mark, its name, where it runs and the step it is at, and how long it has worked. */
function RunRow({ agent, naming, doing, projectNamed }: {
  agent: ActiveAgent
  /** The name is still being made: the row holds its place, as the sidebar's does. */
  naming: boolean
  /** The step it is at, or the last thing it said, on one line. */
  doing: string | undefined
  projectNamed: boolean
}) {
  const host = useModuleHost()
  // A run on a host beside this computer's (#1668, #2394): no process here backs the row, so it says where it runs.
  const hosts = useRunHosts(agent.host !== undefined ? agent.projectId : null)
  const label = useProjectLabel()
  return (
    // The run's mark is the hexagon, 14 in the row's 16 place (rulings-5: at least 12 of ink).
    <PanelRow
      state={<RunMark status="running" />}
      title={
        naming ? (
          <>
            <Skeleton className="my-0.5 h-4 w-2/3" aria-hidden />
            <span className="sr-only">Naming this session</span>
          </>
        ) : (
          activeLabel(agent)
        )
      }
      meta={[
        agent.host !== undefined && (hosts.find(one => one.id === agent.host)?.label ?? 'Another host'),
        projectNamed && (agent.under?.map(project => label(project.id, project.name)).join(', ') || label(agent.projectId, agent.projectName)),
        agent.computer && <OnComputer computer={agent.computer} />,
        // The part that gives way, with its last step: its start shows and its end is cut, so the words before it stay
        // whole. A middle cut left a narrow row only a scrap of the name's middle ("ount-c").
        agent.branch && {
          fact: (
            <span className="font-mono" title={agent.branch}>
              {agent.branch}
            </span>
          ),
          className: 'not-last:shrink',
        },
        doing !== undefined && <span title={doing}>{doing}</span>,
      ]}
      fact={
        <span title={`Started ${formatDateTime(agent.startedAt)}`} className="tabular-nums">
          {formatDuration(Date.now() - Date.parse(agent.startedAt))}
        </span>
      }
      href={host.agentHref(agent.projectId, agent.agentId)}
      // The session, project and run both, never just the launcher (#1189).
      onClick={() => host.openAgent(agent.projectId, agent.agentId)}
    />
  )
}

/**
 * What a run is doing, in a row's words: the call it is at as its chat's live line says it ("Running
 * the web tests", "Reading AGENTS.md"), else the last thing it said.
 */
function doingWords(doing: AgentDoing | undefined, agents: readonly AgentSaid[] | undefined): string | undefined {
  if (doing?.step === undefined) return doing?.doing
  return goingOnWords(agents?.find(agent => agent.id === doing.driver)?.calls, doing.step)
}

// A working session's one-liner: what the sidebar shows for it (`runName`); its project is the last resort.
function activeLabel(a: ActiveAgent): string {
  return runName(a) ?? (a.scope?.trim() || a.projectName)
}

/**
 * Where a row's run runs, when another computer started it and its record came through the
 * project's shared records (#1648): a laptop and the computer's name. The name is the first part of
 * the row to give up width.
 */
function OnComputer({ computer }: { computer: { name: string } }) {
  return (
    <span className="flex min-w-0 max-w-40 shrink-[4] items-center gap-1 text-xs text-muted-foreground">
      <Laptop className="h-3 w-3 shrink-0" aria-hidden />
      <span className="truncate">on {computer.name}</span>
    </span>
  )
}
