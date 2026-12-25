import type { ProjectRef, PullRequestCheck, RunEvent, RunHost, RunOptions, RunRef, RunSummary, RunsWanted } from '@openagt/hooks'

/**
 * The runs, as the shell reads them (#2394, decision 14): every `run.host` says its own, this
 * computer's and the ones beside it (a CI runner), and the shell reads
 * no run's files itself. A run here is the shell's page shape, {@link AgentMeta}, made from what its
 * host says ({@link metaOf}); what a module adds to a run's row (how its pull request stands, the
 * work it left on this machine) is that module's read, marked on it beside.
 */

/** How a run stands, as the pages say it. */
export type AgentStatus = 'running' | 'done' | 'stopped' | 'failed' | 'waiting' | 'paused'

/** A run, as the dashboard's lists and pages show it. */
export interface AgentMeta {
  status: AgentStatus
  /** Stable, path-safe id for this run (derived from {@link startedAt}). */
  id: string
  /** ISO timestamp the run started. */
  startedAt: string
  /** ISO timestamp its agent was last prompted, whoever or whatever sent it: the order of the lists of runs. */
  promptedAt: string
  /** ISO timestamp it last changed: its end, else its start. */
  updatedAt: string
  /** ISO timestamp the run ended, absent while it is going. */
  endedAt?: string
  /** What the run cost so far in US dollars; absent until its agent says. */
  cost?: number
  /** The computer it runs or ran on, by its name. */
  host?: string
  /**
   * Whose run it is, by the email its record is kept under: the git user of the computer that
   * ran it. A run of this computer's that has no record yet is its project's git user's.
   */
  person?: string
  /** The scheduler's command that started it on its own, nobody asking: the sidebar marks it with the scheduler's clock, not a person's picture. */
  scheduled?: string
  /** What this session was asked for. */
  intent?: string
  /** The session's short name, as a list shows it: two to five words a small model gave it. */
  title?: string
  /** Set while that name is being asked for: a list holds the run's place for it then. */
  naming?: true
  /** The branch the run was told to start from, by its name: a person's local branch picked in the launcher. Absent on a run that started from origin's default branch. */
  base?: string
  /** How far the run takes its work when its agent finishes: `commit`, `branch`, `pr` or `merge`; absent on a run with none. The session's "Auto" pick shows it. */
  publish?: string
  /** The run's options, one slice per module, as its record keeps them: what its box's controls say. */
  options?: RunOptions
  /**
   * A session with no project: the projects it is listed under, each one it has a copy of
   * (`dashboard/projects-under.ts`). Its row opens on its own page, the sessions'.
   */
  under?: { id: string; name: string }[]
  /** The folder the run's agent works or worked in. */
  workspace?: string
  /** The coding agent it is on, by its id (`RunAgent.id`). */
  driver?: string
  /** The branch the agent's work is on: for a run with a checkout, the one it has out now. */
  branch?: string
  /** The pull request this session's work is on. */
  pr?: { number: number; url: string }
  /** The command that picks the run's agent session back up in a terminal, as its coding agent says it. */
  resumeCommand?: string
  /** The run was started by another computer (#1648): its {@link host} is not this one. Marked on the way to the dashboard. */
  otherHost?: boolean
  /** It ended clean and the process that ran it is still saving its record and cleaning up its checkout: the window every surface says "saving…" for. */
  saving?: boolean
  /** How the run's pull request stands ({@link pr}), as the git host last said: marked on the way to the dashboard. */
  prState?: 'open' | 'draft' | 'merged' | 'closed'
  /** The title of the run's pull request, as the git host last said: the jump finds the run by it. Marked like {@link prState}. */
  prTitle?: string
  /** The lines the run's pull request adds and takes out, as the git host last counted its diff: marked like {@link prState}. */
  prDiff?: { additions: number; deletions: number }
  /** The checks of the run's pull request's last commit, while it is open, as the git host last listed them: marked like {@link prState}. */
  prChecks?: PullRequestCheck[]
  /** The branch the run's pull request goes into, while it conflicts with it, as the git host last said with its checks: marked like {@link prState}. */
  prConflictsWith?: string
  /** The pull requests the run opened before {@link pr}, oldest first, each marked with how it stands like {@link prState}, with its branch, its own lines added and taken out, its checks, and the branch it conflicts with. */
  earlierPrs?: { number: number; url: string; state?: 'open' | 'draft' | 'merged' | 'closed'; branch?: string; diff?: { additions: number; deletions: number }; checks?: PullRequestCheck[]; conflictsWith?: string }[]
  /** The pull requests of its copies of other repositories, by the copy's name, each marked with how it stands like {@link prState}, its own lines added and taken out, its checks, and the branch it conflicts with. */
  copyPrs?: { repo: string; number: number; url: string; branch?: string; state?: 'open' | 'draft' | 'merged' | 'closed'; diff?: { additions: number; deletions: number }; checks?: PullRequestCheck[]; conflictsWith?: string }[]
  /** Where this run executes: a host's id for a run on a host beside this computer's (`run.host`: a CI runner's), absent for one on this computer. */
  target?: string
  /** The model the run's agent was started with; absent when it was left on the agent's own default. */
  model?: string
  /** How hard that model was told to think, by the coding agent's own names; absent, it thinks as it does by default. */
  effort?: string
  /** The account its coding agent is on, as the run card last recorded it. */
  codingAccount?: string
  /** How much of the model's context the conversation fills, as of its agent's newest model call, while a turn goes on too; absent when the agent reports no reading. */
  contextTokens?: number
  /** How much the model's context holds, as its coding agent said at the last turn; absent where it said nothing. */
  contextWindow?: number
  /** The most tokens of conversation the session holds before its agent compacts it: the Context card's total where the model holds more. */
  contextCap?: number
  /** Running, since when its agent's turn is over and it waits, idle, on commands it runs in the background: "In background", not working, nor waiting on the person. */
  backgroundSince?: string
}

/** The origin's name a published branch it started from is kept under, which a page names the branch without. */
const ON_ORIGIN = 'origin/'

/** A run as its host says it, in the shell's page shape: `local` is the host that is this computer's. */
export function metaOf(run: RunSummary, local: string): AgentMeta {
  const base = run.base
  return {
    id: run.id,
    status: run.status === 'working' ? 'running' : run.status,
    startedAt: run.startedAt,
    promptedAt: run.promptedAt ?? run.startedAt,
    updatedAt: run.endedAt ?? run.startedAt,
    ...(run.endedAt !== undefined ? { endedAt: run.endedAt } : {}),
    ...(run.cost !== undefined ? { cost: run.cost } : {}),
    ...(run.computer !== undefined ? { host: run.computer } : {}),
    ...(run.person !== undefined ? { person: run.person } : {}),
    ...(run.scheduled !== undefined ? { scheduled: run.scheduled } : {}),
    ...(run.prompt ? { intent: run.prompt } : {}),
    ...(run.title !== undefined ? { title: run.title } : {}),
    ...(run.naming ? { naming: true as const } : {}),
    ...(base !== undefined ? { base: base.startsWith(ON_ORIGIN) ? base.slice(ON_ORIGIN.length) : base } : {}),
    ...(run.options?.publish !== undefined ? { publish: run.options.publish } : {}),
    ...(run.options !== undefined ? { options: run.options } : {}),
    ...(run.workspace !== undefined ? { workspace: run.workspace } : {}),
    ...(run.agent !== undefined ? { driver: run.agent.id } : {}),
    ...(run.agent?.model !== undefined ? { model: run.agent.model } : {}),
    ...(run.agent?.effort !== undefined ? { effort: run.agent.effort } : {}),
    ...(run.agent?.account !== undefined ? { codingAccount: run.agent.account } : {}),
    ...(run.contextTokens !== undefined ? { contextTokens: run.contextTokens } : {}),
    ...(run.contextWindow !== undefined ? { contextWindow: run.contextWindow } : {}),
    ...(run.contextCap !== undefined ? { contextCap: run.contextCap } : {}),
    ...(run.backgroundSince !== undefined && run.status === 'working' ? { backgroundSince: run.backgroundSince } : {}),
    ...(run.branch !== undefined ? { branch: run.branch } : {}),
    ...(run.pr ? { pr: run.pr } : {}),
    ...(run.earlierPrs ? { earlierPrs: run.earlierPrs } : {}),
    ...(run.copyPrs ? { copyPrs: run.copyPrs } : {}),
    ...(run.session?.resume !== undefined ? { resumeCommand: run.session.resume } : {}),
    ...(run.saving ? { saving: true } : {}),
    ...(run.host !== local ? { target: run.host } : {}),
  }
}

/** Where the shell asks about runs: every host of a project, this computer's first. */
export interface RunHosts {
  /** This computer's host, by its id (`LOCAL_HOST`). */
  local: string
  /** The hosts a project's runs are on, this computer's first; a session with no project's too. */
  of(project?: ProjectRef): Promise<RunHost[]>
}

/** Newest run first: an id sorts chronologically, so the id order is the time order. */
const byIdDesc = (a: { id: string }, b: { id: string }): number => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)

/**
 * A project's runs, or the sessions with no project, newest first, as every host of it says them:
 * each run once, the first host that has it keeping it. Throws where a host cannot answer.
 */
export async function runsOf(hosts: readonly Pick<RunHost, 'list'>[], project: ProjectRef | undefined, wanted: RunsWanted = {}): Promise<RunSummary[]> {
  const answers = await Promise.all(hosts.map(host => host.list(project, wanted)))
  const seen = new Set<string>()
  return answers
    .flat()
    .filter(run => !seen.has(run.id) && seen.add(run.id))
    .sort(byIdDesc)
}

/** The same in the shell's page shape, one row per run. A host that cannot answer has none. */
export async function readRuns(hosts: RunHosts, project: ProjectRef | undefined, wanted: RunsWanted = {}): Promise<AgentMeta[]> {
  const asked = (await hosts.of(project)).map((host): Pick<RunHost, 'list'> => ({ list: (...of) => host.list(...of).catch((): RunSummary[] => []) }))
  return (await runsOf(asked, project, wanted)).map(run => metaOf(run, hosts.local))
}

/** One run, as its host says it; none when no host has it. */
export async function readRun(hosts: RunHosts, project: ProjectRef | undefined, id: string): Promise<AgentMeta | undefined> {
  return (await readRuns(hosts, project, { ids: [id] }))[0]
}

/** How long a read of a run's events waits for its host to have them all: a run just started has its diary a moment later. */
const EVENTS_WAIT_MS = 5_000

/**
 * A run's events as they are now, for a reader that replays them: what its host streams up to the
 * end-of-replay marker. None for a host that streams no events.
 */
export async function readRunEvents(host: RunHost, run: RunRef, within = EVENTS_WAIT_MS): Promise<RunEvent[] | undefined> {
  if (!host.events) return undefined
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), within)
  const events: RunEvent[] = []
  try {
    for await (const event of host.events(run, stop.signal)) {
      if (event.kind === 'stream-sync') break
      if (event.kind !== 'partial') events.push(event)
    }
  } finally {
    clearTimeout(timer)
    stop.abort()
  }
  return events
}

/** How long a line saying what a run is doing may be. */
const DOING_MAX = 140

/**
 * What a working run is doing, as its row of a list of subagents says it: the last thing it did (a
 * tool it used, with what) or said, on one line; the last tool it used; and how many calls it made so far.
 */
export interface AgentDoing {
  doing?: string
  /**
   * The call it is at, when a call is the last thing it did, in the parts its line in the chat is
   * said from: the tool, what it was given, and the agent's own few words for it.
   */
  step?: { label: string; detail?: string; summary?: string }
  /** Its coding agent, by id: whose words for its calls say its step. */
  driver?: string
  tool?: string
  calls: number
}

/** What a run's events say it is doing; none when they say no step and no word. */
export function doingOf(events: readonly RunEvent[]): AgentDoing | undefined {
  let doing: string | undefined
  let step: AgentDoing['step']
  let tool: string | undefined
  let calls = 0
  for (const event of events) {
    if (event.kind !== 'driver') continue
    const driven = event.event
    const text = driven.type === 'action' ? (driven.detail !== undefined ? `${driven.label} ${driven.detail}` : driven.label) : driven.type === 'text' ? driven.text : undefined
    if (driven.type === 'action') {
      calls++
      tool = driven.label
      step = { label: driven.label, ...(driven.detail !== undefined ? { detail: driven.detail } : {}), ...(driven.summary !== undefined ? { summary: driven.summary } : {}) }
    }
    const flat = text?.replace(/\s+/g, ' ').trim()
    if (flat) {
      doing = flat.length > DOING_MAX ? flat.slice(0, DOING_MAX - 1) + '…' : flat
      // Words said after the call: they are the last thing it did.
      if (driven.type === 'text') step = undefined
    }
  }
  if (doing === undefined && calls === 0) return undefined
  return { ...(doing !== undefined ? { doing } : {}), ...(step !== undefined ? { step } : {}), ...(tool !== undefined ? { tool } : {}), calls }
}
