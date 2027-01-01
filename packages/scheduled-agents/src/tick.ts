import type { DriverReadiness, AgentAccount, UsageWindow } from '@openagt/agent-driver'
import { freesIn, isLimited, markerCard, runnerMark, type RunCard, type RunnerMark } from '@openagt/sessions'
import type { Publish } from '@openagt/sessions'
import type { TeamCaller } from '@openagt/team'
import type { DataWrite } from '@openagt/local-data'
import type { AutomationLimitArgs, AutomationRoom } from './plugin.js'
import { AGENT_LABELS, DEFAULT_AGENT, NOW_READY_MS, isAgent, skillsDirsOf, type AgentName } from './names.js'
import type { LastRun } from './records.js'
import { dueFrom, localStamp, paceInForce, paceText } from './pace.js'
import { checkFailure, checkFound, eachItems, isDue, lastRunValue, neverStartedSince, ownAttached, resumeText, takenTasks, type CheckResult, type StartItem } from './check.js'
import { ableAgents, commandPrompt, skillFile, skillsDirFor, type Schedule, type ScheduledCommand } from './schedule.js'
import type { StartPoint } from './start-point.js'
import { accountInForce, agentInForce, capInForce, effortInForce, listed, modelInForce, publishInForce, switchedOnAt, type State, type TickDecision, type TickRecord } from './state.js'

/**
 * One tick (#1774): sweep, read the schedule, and for each command decide in
 * the cheapest order — can the coding agent run it, is it switched on on this machine, is it due by its pace (this machine's, else its skill's), is its check
 * due, is its cap reached, is its skill where a run's checkout starts, can the coding agent start at all, is there an account with room — then mark and spawn one run. Every decision is one line in the state, so a
 * dashboard or a person reads why nothing started without a log. A run its check started is handed
 * what the check printed, with its prompt. A row with `each` has a line for each item its check
 * prints: a run it resumes, or a new one it starts for what the item names.
 *
 * The limit is asked only when everything else says start: a module that limits unattended work
 * may read the agent's quota, which spawns its CLI.
 *
 * Two processes can start the same command (the scheduler, and a person's "Run now"). Each marks
 * before it spawns, then counts again: the marker that landed second past the cap is withdrawn, and
 * that one does not spawn. A marker that could not be written is no spawn either.
 */

export interface TickDeps {
  state: State
  schedule: Schedule
  host: string
  now: () => Date
  sweep: () => Promise<unknown>
  /** Where a run's checkout starts, brought up to date, and whether a file is there: a skill that is not is no command to the run's agent. */
  atStart: (file: string) => Promise<StartPoint & { there: boolean }>
  /** Run a check, which reads `lastRun` as `$LAST_RUN` and `switchedOn` as `$SWITCHED_ON`. */
  check: (shell: string, lastRun: string, switchedOn: string) => Promise<CheckResult>
  /** Whether the command is switched on on this machine as of now: a person may have switched it off, or removed it, since the tick read the state. */
  stillOn: (command: string) => Promise<boolean>
  /** When the command last started, ISO; nothing when it never did. */
  lastStart: (command: string) => Promise<string | undefined>
  inFlight: (command: string) => Promise<RunCard[]>
  /** A run's record, for a run a row resumes; nothing for a run this project has no record of. */
  findRun: (id: string) => Promise<RunCard | undefined>
  /** Whether a process of the run holds its lock: a resume spawned a moment ago, whose record does not say running yet. */
  busy: (id: string) => Promise<boolean>
  /** Whether a coding agent's CLI can start a session: a missing or logged-out one starts nothing. */
  ready: (agent: AgentName, on: { caller?: TeamCaller | undefined; profile?: string | undefined }) => Promise<DriverReadiness>
  /** An agent's accounts the project's runs use, in the order they try them: unattended work goes on the first not at its limit, or where {@link TickDeps.limit} finds room. A run for `caller`, a teammate, uses theirs and the shared ones, in their order. */
  accounts?: (agent: AgentName, caller?: TeamCaller) => Promise<AgentAccount[]>
  /** How full an account of an agent is now; nothing when it cannot be read. */
  usage: (agent: AgentName, account: AgentAccount) => Promise<readonly UsageWindow[] | undefined>
  /** Where the plugins that limit automations (`automationLimit`) let a run go; none: wherever runs go. */
  limit?: (args: Omit<AutomationLimitArgs, 'settings' | 'dir'>) => Promise<AutomationRoom>
  mint: () => string
  writeMarker: (card: RunCard) => Promise<DataWrite>
  withdrawMarker: (id: string) => Promise<unknown>
  /** The person's own model and effort for runs on `agent`, as their sessions start on: what a run starts on where its command names no model. `caller`'s, for a run started for a teammate. */
  picked: (agent: AgentName, caller?: TeamCaller) => Promise<{ model?: string; effort?: string }>
  /**
   * What a run on `agent` is on, given the model and the effort named for it: those, and for the
   * part nobody named, what the agent runs where nothing is picked, the model the person's agent
   * profile shows as picked. So a run's model is said at its start, never left to the account it starts on.
   */
  startsOn: (agent: AgentName, named: { model?: string; effort?: string }) => Promise<{ model?: string; effort?: string }>
  /**
   * Whose a run is that the words of `login`, on the git host, started: on a machine shared by a
   * team, the teammate they are; the guest they are when the check says they are none of this
   * OpenAgent's people (`guest`). None for this computer's own person, whose runs are the machine's.
   */
  callerOf?: (login: string, guest: boolean) => Promise<TeamCaller | undefined>
  /** The person a run is for, with their role on the team as it stands now, not as the run's record has it. */
  roleNow?: (caller: TeamCaller) => Promise<TeamCaller>
  /** Start the run's process, detached; resolves once it is spawned. `startedAt` is the start its record keeps, `attached` what the agent is handed with the prompt, `task` the one it is started for and `items` what it works on, either of which it is named after, `branch` the existing branch it works on, `for` what it is for, `row` the command's row, `calledBy` whose words called for it, `startedBy` the same when it is an agent's account, `caller` the teammate the run is for, when those words are a teammate's. */
  spawn: (run: { id: string; prompt: string; startedAt: string; driver: AgentName; model?: string; effort?: string; publish?: Publish; attached?: string; task?: string; items?: string[]; branch?: string; for?: string; row: string; calledBy?: string; scheduled?: string; startedBy?: string; caller?: TeamCaller; account?: string; gitAccount?: string }) => Promise<void>
  /**
   * Continue an ended run in its own process, with the text it is told and the row that resumes it, and the plugin whose
   * skill gives the row, which it goes on with wherever it is (a run of another project, #2770), for whose words when one
   * person's, on the account picked for it; resolves once it is spawned.
   */
  resume: (run: { id: string; text: string; row: string; plugin?: string; calledBy?: string; account?: string }) => Promise<void>
  /** Whether the scheduler was told to stop while this tick runs: then nothing more is started. */
  stopped?: () => boolean
  log?: (line: string) => void
}

export async function tick(deps: TickDeps): Promise<TickRecord> {
  const at = deps.now().toISOString()
  // A schedule that cannot be read is named on every tick, on or off: nothing else says why a skill's commands are missing.
  const unreadable = deps.schedule.unreadable.map(({ skill, reason, own }): TickDecision => ({ command: skill, outcome: `${own ? 'unlisted automation' : 'unreadable schedule'}: ${reason}` }))
  const record: TickRecord = { at, decisions: unreadable, schedule: deps.schedule.commands.map(listed) }
  await deps.sweep()
  if (!deps.state.on) return { ...record, note: 'off' }
  if (record.decisions.length === 0 && deps.schedule.commands.length === 0) return { ...record, note: 'no automations in this project' }

  const held = noReadings()
  for (const command of deps.schedule.commands) record.decisions.push(...(await decisions(deps, command, held)))
  return record
}

/**
 * Between the minute's ticks: the rows whose skill lets their check run more often (`check-every`)
 * and that `due` says are due again, decided as a tick decides them, with no sweep,
 * which the minute's tick does. Their decisions are no record: the next tick writes every row's.
 */
export async function glance(deps: TickDeps, due: (command: ScheduledCommand) => boolean): Promise<TickDecision[]> {
  if (!deps.state.on) return []
  const held = noReadings()
  const decided: TickDecision[] = []
  for (const command of deps.schedule.commands) {
    if (command.checkEvery && due(command)) decided.push(...(await decisions(deps, command, held)))
  }
  return decided
}

/** What starting a command by hand answered: the run it started or resumed, or the decisions that started none, in the tick's own words. */
export type StartedNow = { ok: true; run: LastRun; resumed?: true } | { ok: false; outcome: string }

/**
 * Start one run of a command now, because a person asked: whatever its switch on this machine,
 * without waiting for its pace, and whatever quota is left, as for any run a person starts. The
 * rest holds as on a tick: a command with a check starts only when the check finds work, and its
 * run is handed what the check printed; the cap, where a run's checkout starts and whether the
 * coding agent can start are as on a tick. Nothing is swept: the
 * sweep is the scheduler's, and a second sweeper could take a run the scheduler is starting for
 * one that never began.
 *
 * Whoever asked waits for the answer, and a dashboard ends a command that takes too long. So a
 * start that is not ready in time is given up before anything is written: ended after its marker
 * and before its run, the command would leave a record that says running for a run that never was.
 */
export async function startNow(deps: TickDeps, command: ScheduledCommand, clock: () => number = Date.now): Promise<StartedNow> {
  const giveUpAt = clock() + NOW_READY_MS
  const decided = await decide(deps, command, noReadings(), { late: () => clock() > giveUpAt })
  // A row with each may start or resume several: the first is the answer, and the rest are on their records.
  const first = decided.find(d => d.started)
  return first?.started ? { ok: true, run: first.started, ...(first.outcome.startsWith('resumed ') ? { resumed: true as const } : {}) } : { ok: false, outcome: decided.map(d => d.outcome).join('; ') }
}

/** What a tick reads once and holds for every command it decides: each reading spawns the agent's CLI. */
interface Readings {
  /** Per coding agent. */
  readiness: Record<string, DriverReadiness>
  /** The accounts runs take, per coding agent, and per teammate a run is for ({@link accountsOf}). */
  accounts: Record<string, AgentAccount[]>
  /** How full each account asked about is, per coding agent and account ({@link usageOf}): one that could not be read is not asked again either. */
  usage: Record<string, Promise<readonly UsageWindow[] | undefined>>
}

/** A tick's readings before it asked any. */
const noReadings = (): Readings => ({ readiness: {}, accounts: {}, usage: {} })

/** One line of what was decided for a command, and the run it started or resumed, as the command's last run. */
interface Decided {
  outcome: string
  started?: LastRun
}

/**
 * Decide one command, and start its run when everything says so: one line, and the run when one
 * started, as the command's last run. A row with `each` has a line per item its check prints, and
 * resumes or starts each that can go now. `byHand` is a person asking for a run now: the switch, the
 * pace and the quota are not asked, a check asks what is new since a day ago when the command
 * never started and is switched off here, and a start that is `late` by the time it would be
 * written is given up.
 */
async function decide(deps: TickDeps, command: ScheduledCommand, held: Readings, byHand?: { late: () => boolean }): Promise<Decided[]> {
  const asked = await ask(deps, command, byHand)
  if ('outcome' in asked) return [asked]
  return command.each ? eachNamed(deps, command, asked, held, byHand) : [await start(deps, command, asked, held, byHand)]
}

/** One command decided, as the lines a tick records of it: each outcome, with the run it started or resumed. */
async function decisions(deps: TickDeps, command: ScheduledCommand, held: Readings): Promise<TickDecision[]> {
  return (await decide(deps, command, held)).map(({ outcome, started }) => ({ command: command.name, outcome, ...(started ? { run: started.id } : {}) }))
}

/** Whether a command is due now, and what its check found when it has one: what a start and a resume both go on from. */
type Asked = { now: Date; found?: { stdout: string; lastRun: string } }

/** The questions every command is asked first, in the cheapest order: can its coding agent run it, is it switched on here, is it due by its pace, does its check find work. */
async function ask(deps: TickDeps, command: ScheduledCommand, byHand?: { late: () => boolean }): Promise<Asked | Decided> {
  // A row with each is asked per item: a run it resumes is on its own coding agent.
  if (!command.each) {
    // The coding agent the run would be on: this machine's pick, else what the command's skill is made for.
    // An automation kept on this machine is no skill: a run is handed its text, so no folder and no commit has to hold it.
    const agent = agentInForce(deps.state, command)
    if (!ableAgents(command).includes(agent)) return { outcome: notACommandOf(command, agent) }
  }
  const switchedOn = switchedOnAt(deps.state, command.name)
  if (switchedOn === undefined && !byHand) return { outcome: 'switched off on this machine' }
  // When the command is asked about: the start of a run started now. The next check's "since the
  // last start" then begins before this check ran, not the seconds later the run's process began,
  // and nothing that came in between is missed.
  const now = deps.now()
  // The pace in force: this machine's pick, else the skill's; none for a command its check alone paces.
  const pace = byHand ? undefined : paceInForce(deps.state.paces?.[command.name], command)
  const last = pace || command.when !== undefined ? await deps.lastStart(command.name) : undefined
  if (pace) {
    // The pace before the check: the records are on disk already, the check spawns a shell.
    const from = dueFrom(pace, last === undefined ? undefined : new Date(last), now, command.when !== undefined)
    if (now.getTime() < from.getTime()) return { outcome: pace.at ? `not due (next start from ${localStamp(from)}, every ${paceText(pace)})` : `not due (last start ${age(now.getTime() - Date.parse(last!))} ago, every ${paceText(pace)})` }
  }
  // What the check printed, handed to the run it starts: a command its pace alone starts has none.
  if (command.when === undefined) return { now }
  // What is new for the check: since its command last started, or since it was switched on here when that is later.
  const since = lastRunValue(latest(last, switchedOn) ?? neverStartedSince(now))
  // When the command was switched on here: a check that starts runs for what is new leaves what came before.
  const on = lastRunValue(switchedOn ?? neverStartedSince(now))
  const checked = await deps.check(command.when, since, on).catch((err): CheckResult => ({ ok: false, stdout: '', stderr: String(err) }))
  if (!checked.ok) return { outcome: `check failed: ${checkFailure(checked.stderr)}` }
  // What a check that went well says on stderr is for the log: a comment it hands no run, and why (#3037).
  for (const line of checked.stderr.split('\n')) if (line.trim() !== '') deps.log?.(`[scheduler] ${command.name}: ${line.trim()}`)
  if (!isDue(checked.stdout)) return { outcome: 'not due' }
  return { now, found: { stdout: checked.stdout, lastRun: since } }
}

/**
 * Start one run of a command that is due: its cap, where a run's checkout starts, its coding agent,
 * the quota, then its marker and its process. For an item of a row with `each`, the run is handed
 * the item's words, works on its branch when it names one, and its marker names what it is for:
 * `resumed` are the row's runs resumed in this tick, in flight with the rest though no record says so yet.
 */
async function start(deps: TickDeps, command: ScheduledCommand, { now, found }: Asked, held: Readings, byHand?: { late: () => boolean }, item?: { start: StartItem; resumed: string[] }): Promise<Decided> {
  // The coding agent the run is on, and its model: this machine's picks, else what the command's skill is made for, else
  // the person's Default profile's for that agent, else the one the agent runs where nothing is picked. The effort is the one picked
  // here for that model, else that profile's, which goes with its model, else the model's own: an effort is a level of one model. The account is the one picked here, else that profile's, else the one with room that resets first.
  // A run a teammate's words started is theirs, whichever agent account they called (#2671's `@suleimansh-agent` of
  // brillout's is brillout's session): on their own Default profile and accounts, its record and its commits theirs.
  // Someone who is none of this OpenAgent's people is the run's guest: theirs, on this computer's Default profile and accounts.
  // One an agent's account started, nobody asking (an issue it opened), is whoever's added the account, and its record names the account.
  const whose = item?.start.agent ? item.start.person : item?.start.by
  const caller = whose !== undefined ? await deps.callerOf?.(whose, item?.start.guest === true).catch(() => undefined) : undefined
  const agent = agentInForce(deps.state, command)
  const own = await deps.picked(agent, caller).catch(() => ({}) as { model?: string; effort?: string })
  const named = modelInForce(deps.state, command, agent)
  const profiled = named ?? own.model
  const hard = effortInForce(deps.state, command.name, agent, named) ?? (profiled === own.model ? own.effort : undefined)
  // Where nobody named one, the model and the level the agent profile's page shows as picked (#3128).
  const asNamed = { ...(profiled !== undefined ? { model: profiled } : {}), ...(hard !== undefined ? { effort: hard } : {}) }
  const { model, effort } = await deps.startsOn(agent, asNamed).catch(() => asNamed)
  // An account picked here for the command that the teammate may not use is not their run's.
  const picked = accountInForce(deps.state, command.name, agent)
  const account = picked !== undefined && caller !== undefined && !(await accountsOf(deps, held, agent, caller)).some(a => a.name === picked) ? undefined : picked
  if (item && !ableAgents(command).includes(agent)) return { outcome: notACommandOf(command, agent) }
  // The cap in force: this machine's number for the command, else the skill's, held against its runs in flight.
  const cap = capInForce(deps.state, command)
  const running = [...(await deps.inFlight(command.name)).map(describe), ...(item?.resumed ?? [])]
  if (running.length >= cap) return { outcome: capReached(running) }
  // A run's checkout starts from the project's published commit, not from the files here: a skill
  // that is not there is no command to the agent. Asked only now, when a run would start: it fetches.
  // A plugin's skill is linked into the checkout by the run itself.
  if (command.text === undefined && command.plugin === undefined) {
    const start = await deps.atStart(skillFile(command, skillsDirFor(command, agent)))
    if (!start.there) return { outcome: `not on ${start.ref}${start.reached ? '' : ' as this clone last saw it'}: a run's checkout starts from ${start.ref}, and the command's skill is not there` }
  }
  const may = await mayStart(deps, agent, model, held, byHand, account, caller)
  if ('reason' in may) return { outcome: may.reason }
  // So may a person's switch: the check and the readings take seconds, and a command switched off or removed meanwhile starts nothing.
  if (!byHand && !(await deps.stillOn(command.name))) return { outcome: 'switched off on this machine' }
  if (byHand?.late()) return { outcome: lateOutcome() }
  const id = deps.mint()
  const prompt = commandPrompt(command)
  // A skill's run is handed what its check found, an item's run its words; an automation kept on this machine, its text first.
  const said = item && found ? { ...found, stdout: item.start.text } : found
  const attached = command.text !== undefined ? ownAttached(command.text, said) : said ? checkFound(said.stdout, said.lastRun) : undefined
  // What a row with `takes` lists: the first, the task its run works, or all, what its command works on.
  const taken = command.takes !== undefined && found ? takenTasks(found.stdout, command.takes) : undefined
  const tasks = taken === undefined ? {} : command.takes === 'first' ? { task: taken[0]! } : { items: taken }
  // The publish level in force, this machine's pick, else the skill's, goes on the marker and to the run: the agent is told it after its prompt.
  const level = publishInForce(deps.state, command)
  const publish = level !== undefined ? { publish: level } : {}
  // Whom it is for goes on its marker too: a run is recorded where its marker sits, the teammate's folder.
  // A run nobody asked for, neither a person's press nor someone's words, is the scheduler's own: the sidebar shows its clock.
  const unasked = !byHand && item?.start.by === undefined
  const startedBy = item?.start.agent ? item.start.by : undefined
  const mark: RunnerMark = { host: deps.host, ...publish, ...(item ? { for: item.start.for } : {}), ...(item?.start.gitAccount !== undefined ? { gitAccount: item.start.gitAccount } : {}), ...(caller !== undefined ? { startedFor: caller } : {}), ...(unasked ? { scheduled: command.name } : {}), ...(startedBy !== undefined ? { startedBy } : {}) }
  const marked = await deps.writeMarker(markerCard({ id, startedAt: now.toISOString(), prompt, driver: agent, ...(model !== undefined ? { model } : {}), mark }))
  if (!marked.ok) {
    // Whatever of it was written is taken back, so no record says running for a run that never was.
    await deps.withdrawMarker(id)
    return { outcome: `not started: its record could not be written: ${marked.error}` }
  }
  // Both processes' markers may have landed. The cap is the first `cap` ids in time order;
  // a marker ranked past it is withdrawn by the one that wrote it.
  const after = await deps.inFlight(command.name)
  const rank = after.map(card => card.id).sort().indexOf(id)
  if (rank < 0) {
    // The marker is no longer a running one: another process of this machine swept it, as a run that never began, before this one started it.
    await deps.withdrawMarker(id)
    return { outcome: 'not started: its record was closed before the session began' }
  }
  if (rank + (item?.resumed.length ?? 0) >= cap) {
    await deps.withdrawMarker(id)
    return { outcome: capReached([...after.filter(c => c.id !== id).map(describe), ...(item?.resumed ?? [])]) }
  }
  // One run for what an item names, as each account: the first marker in time order keeps it.
  const sameAccount = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase()
  const first = item && after.filter(card => runnerMark(card)?.for === item.start.for && sameAccount(runnerMark(card)?.gitAccount, item.start.gitAccount)).map(card => card.id).sort()[0]
  if (first !== undefined && first !== id) {
    await deps.withdrawMarker(id)
    return { outcome: `session ${first} is already working on ${item!.start.for}` }
  }
  try {
    await deps.spawn({ id, prompt, startedAt: now.toISOString(), driver: agent, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}), ...publish, ...(attached !== undefined ? { attached } : {}), ...tasks, ...(item?.start.branch !== undefined ? { branch: item.start.branch } : {}), ...(item ? { for: item.start.for } : {}), row: command.name, ...(item?.start.by !== undefined ? { calledBy: item.start.by } : {}), ...(unasked ? { scheduled: command.name } : {}), ...(startedBy !== undefined ? { startedBy } : {}), ...(caller !== undefined ? { caller } : {}), ...(item?.start.gitAccount !== undefined ? { gitAccount: item.start.gitAccount } : {}), ...(may.account !== undefined ? { account: may.account } : account !== undefined ? { account } : {}) })
    return { outcome: `started ${id}`, started: { id, at: now.toISOString() } }
  } catch (err) {
    // No record says running for a run that never was.
    await deps.withdrawMarker(id)
    return { outcome: `could not start: ${err instanceof Error ? err.message : String(err)}` }
  }
}

/**
 * Each item a row's check printed, one line each: the runs it names resumed first, then a run
 * started for each new thing it names. A run goes on with the coding agent, model and publish
 * level its record names, so readiness and the quota are asked per run, for its own agent and
 * model; one that cannot go now says why, and its check names it again at a later tick. Only this
 * machine's runs, and none still running. The cap counts the row's runs in flight, those resumed
 * in this tick with them: their records say running only once their own process wrote them.
 */
async function eachNamed(deps: TickDeps, command: ScheduledCommand, asked: Asked, held: Readings, byHand?: { late: () => boolean }): Promise<Decided[]> {
  const { now, found } = asked
  const named = eachItems(found!.stdout)
  if (typeof named === 'string') return [{ outcome: `check printed no list of runs: ${named}` }]
  const cap = capInForce(deps.state, command)
  const running = (await deps.inFlight(command.name)).map(describe)
  const resumed: string[] = []
  const decided: Decided[] = []
  for (const { run, text, by } of named.resumes) {
    const why = await whyNot(run)
    if (typeof why === 'string') {
      decided.push({ outcome: `run ${run} not resumed: ${why}` })
      continue
    }
    try {
      await deps.resume({ id: run, text: resumeText(command, text, found!.lastRun), row: command.name, ...(command.plugin !== undefined ? { plugin: command.plugin } : {}), ...(by !== undefined ? { calledBy: by } : {}), ...(why.account !== undefined ? { account: why.account } : {}) })
      running.push(run)
      resumed.push(run)
      decided.push({ outcome: `resumed ${run}`, started: { id: run, at: now.toISOString() } })
    } catch (err) {
      decided.push({ outcome: `run ${run} not resumed: ${err instanceof Error ? err.message : String(err)}` })
    }
  }
  for (const item of named.starts) {
    const outcome = await start(deps, command, asked, held, byHand, { start: item, resumed })
    decided.push(outcome.started ? outcome : { outcome: `no run for ${item.for}: ${outcome.outcome}` })
  }
  return decided

  /** Why the run cannot be resumed now, or the account it goes on with. */
  async function whyNot(run: string): Promise<string | { account?: string }> {
    const card = await deps.findRun(run)
    if (!card) return 'the session was not found'
    const mark = runnerMark(card)
    if (!mark) return 'OpenAgent did not start the session'
    if (mark.host !== deps.host) return `the session is on another computer, ${mark.host}`
    if (card.status === 'running' || card.status === 'paused' || (await deps.busy(run))) return 'the session is still running'
    const agent = card.driver ?? DEFAULT_AGENT
    if (!isAgent(agent)) return `the session runs on ${agent}, which OpenAgent cannot start`
    if (!ableAgents(command).includes(agent)) return notACommandOf(command, agent)
    if (running.length >= cap) return capReached(running)
    // The run goes on for the person its record names, in their role now, whoever's words wake it: on their accounts.
    const person = mark.startedFor && ((await deps.roleNow?.(mark.startedFor)) ?? mark.startedFor)
    const may = await mayStart(deps, agent, card.model, held, byHand, undefined, person, mark.profile)
    if ('reason' in may) return may.reason
    if (!byHand && !(await deps.stillOn(command.name))) return 'switched off on this machine'
    if (byHand?.late()) return lateOutcome()
    return may
  }
}

/**
 * Whether a run on `agent` and `model` may go now: the agent can start, and, but for a run a
 * person asked for, an account is not at its limit, the modules that limit unattended work let it
 * go, and the scheduler was not stopped. The reason when not; else the account the run goes on,
 * where one is picked for it. `only` is the account a person picked for the command: that account
 * alone, and one this computer no longer has starts nothing, rather than another account the
 * person did not pick. `profile` is the agent profile the run is on, Default when unsaid.
 */
async function mayStart(deps: TickDeps, agent: AgentName, model: string | undefined, held: Readings, byHand?: { late: () => boolean }, only?: string, caller?: TeamCaller, profile?: string): Promise<{ reason: string } | { account?: string }> {
  // Read once per tick for each person and agent profile, and only now: it spawns the agent's CLI.
  const readiness = (held.readiness[JSON.stringify([agent, caller?.login.toLowerCase() ?? null, profile ?? null])] ??= await deps.ready(agent, { caller, profile }))
  if (readiness.problems.length > 0) return { reason: `not ready: ${readiness.problems.join(' ')}` }
  if (byHand) return {}
  const now = deps.now().getTime()
  const all = await accountsOf(deps, held, agent, caller)
  if (caller !== undefined && all.length === 0 && deps.accounts !== undefined) return { reason: `no ${AGENT_LABELS[agent]} account on this computer is @${caller.login}'s or shared with the team` }
  const accounts = only === undefined ? all : all.filter(a => a.name === only)
  if (only !== undefined && accounts.length === 0 && all.length > 0) return { reason: `this computer has no ${AGENT_LABELS[agent]} account named ${only}: pick another with Edit` }
  const free = accounts.filter(a => !isLimited(a, now))
  if (accounts.length > 0 && free.length === 0) return { reason: `quota: ${accounts.length === 1 ? `${accounts[0]!.name} is` : `every ${AGENT_LABELS[agent]} account is`} at its limit (${accounts.map(a => `${a.name} ${a.refused !== undefined ? `refused, next try in` : 'free again in'} ${freesIn(a.limitedUntil!, now)}`).join('; ')})` }
  const room = (await deps.limit?.({ agent, ...(model !== undefined ? { model } : {}), accounts: free, usage: account => usageOf(deps, held, agent, account), now })) ?? {}
  if ('reason' in room) return { reason: `quota: ${room.reason}` }
  // Several accounts, or an added one alone (a project's own one): the run is told which, the one a limit named, else the first free one, as a person's run takes it. The person's own login alone is named to no run.
  const several = accounts.length >= 2 || accounts[0]?.login !== undefined
  const account = several ? (room.account ?? free[0]?.name) : undefined
  // The stop may have come in during the readings above: a stopped scheduler starts nothing.
  if (deps.stopped?.()) return { reason: 'not started: the scheduler was stopped' }
  return account !== undefined ? { account } : {}
}

/** The accounts a run on `agent` takes, for `caller` when it is a teammate's: read once a tick. */
async function accountsOf(deps: TickDeps, held: Readings, agent: AgentName, caller?: TeamCaller): Promise<AgentAccount[]> {
  const key = caller !== undefined ? `${agent}@${caller.login.toLowerCase()}` : agent
  return (held.accounts[key] ??= (await deps.accounts?.(agent, caller)) ?? [])
}

/** How full an account of `agent` is: read once a tick. */
function usageOf(deps: TickDeps, held: Readings, agent: AgentName, account: AgentAccount): Promise<readonly UsageWindow[] | undefined> {
  return (held.usage[`${agent}/${account.name}`] ??= deps.usage(agent, account))
}

function notACommandOf(command: ScheduledCommand, agent: AgentName): string {
  return `not a command of ${AGENT_LABELS[agent]}: its skill is only under ${command.dirs.join(' and ')}, not ${skillsDirsOf(agent)}`
}

/** Why a command's cap holds a run back: how many of its runs are in flight, and which. */
function capReached(running: string[]): string {
  return `cap reached (${running.length} in flight: ${running.join(', ')})`
}

function lateOutcome(): string {
  return `getting ready took longer than ${NOW_READY_MS / 1000} seconds: try again`
}

/** The later of two times, either of which may be missing; nothing when both are. */
function latest(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) return a ?? b
  return Date.parse(a) > Date.parse(b) ? a : b
}

/** An age for a decision line: `less than a minute`, `12m`, `3h`, `2d`, floored. */
function age(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'less than a minute'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

function describe(card: RunCard): string {
  const host = runnerMark(card)?.host
  return host ? `${card.id} on ${host}` : card.id
}

export type { TickDecision }
