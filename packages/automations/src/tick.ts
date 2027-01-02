import type { DriverReadiness, AgentAccount, UsageWindow } from '@openagt/agent-driver'
import { freesIn, isLimited, markerCard, runnerMark, type SessionCard, type RunnerMark } from '@openagt/sessions'
import type { Publish } from '@openagt/sessions'
import type { TeamCaller } from '@openagt/team'
import type { DataWrite } from '@openagt/local-data'
import type { AutomationAccount, AutomationLimitArgs, AutomationRoom } from './plugin.js'
import { AGENTS, AGENT_LABELS, DEFAULT_AGENT, NOW_READY_MS, isAgent, skillsDirsOf, type AgentName } from './names.js'
import type { LastSession } from './records.js'
import { dueFrom, localStamp, paceInForce, paceText } from './pace.js'
import { checkFailure, checkFound, eachItems, isDue, lastRunValue, neverStartedSince, ownAttached, resumeText, takenTasks, type CheckResult, type StartItem } from './check.js'
import { ableAgents, promptOf, skillFile, skillsDirFor, type Schedule, type Automation } from './schedule.js'
import type { StartPoint } from './start-point.js'
import { accountInForce, agentInForce, capInForce, effortInForce, listed, modelInForce, publishInForce, switchedOnAt, type Held, type State, type TickDecision, type TickRecord } from './state.js'

/**
 * One tick (#1774): sweep, read the schedule, and for each automation decide in
 * the cheapest order — can the agent provider run it, is it switched on on this computer, is it due by its pace (this computer's, else its skill's), is its check
 * due, is its cap reached, is its skill where a session's copy starts, can the agent provider start at all, is there an account with room — then mark and spawn one session. Every decision is one line in the state, so a
 * dashboard or a person reads why nothing started without a log. A session its check started is handed
 * what the check printed, with its prompt. An automation with `each` has a line for each item its check
 * prints: a session it resumes, or a new one it starts for what the item names.
 *
 * The limit is asked only when everything else says start: a module that limits unattended work
 * may read the agent's usage, which spawns its CLI.
 *
 * Two processes can start the same automation (the scheduler, and a person's "Run now"). Each marks
 * before it spawns, then counts again: the marker that landed second past the cap is withdrawn, and
 * that one does not spawn. A marker that could not be written is no spawn either.
 */

export interface TickDeps {
  state: State
  schedule: Schedule
  host: string
  now: () => Date
  sweep: () => Promise<unknown>
  /** Where a session's copy starts, brought up to date, and whether a file is there: a skill that is not is no command to the session's agent. */
  atStart: (file: string) => Promise<StartPoint & { there: boolean }>
  /** Run a check, which reads `lastRun` as `$LAST_RUN` and `switchedOn` as `$SWITCHED_ON`. */
  check: (shell: string, lastRun: string, switchedOn: string) => Promise<CheckResult>
  /** Whether the automation is switched on on this computer as of now: a person may have switched it off, or removed it, since the tick read the state. */
  stillOn: (automation: string) => Promise<boolean>
  /** When the automation last started, ISO; nothing when it never did. */
  lastStart: (automation: string) => Promise<string | undefined>
  inFlight: (automation: string) => Promise<SessionCard[]>
  /** A session's record, for a session an automation resumes; nothing for a session this project has no record of. */
  findSession: (id: string) => Promise<SessionCard | undefined>
  /** Whether a process of the session holds its lock: a resume spawned a moment ago, whose record does not say running yet. */
  busy: (id: string) => Promise<boolean>
  /** Whether an agent provider's CLI can start a session: a missing or signed-out one starts nothing. */
  ready: (agent: AgentName, on: { caller?: TeamCaller | undefined; profile?: string | undefined }) => Promise<DriverReadiness>
  /** An agent's accounts the project's sessions use, in the order they try them: unattended work goes on the first not at its limit, or where {@link TickDeps.limit} finds room. A session for `caller`, a teammate, uses theirs and the shared ones, in their order. */
  accounts?: (agent: AgentName, caller?: TeamCaller) => Promise<AgentAccount[]>
  /** How full an account of an agent is now; nothing when it cannot be read. */
  usage: (agent: AgentName, account: AgentAccount) => Promise<readonly UsageWindow[] | undefined>
  /** Where the plugins that limit automations (`automationLimit`) let a session go; none: wherever sessions go. */
  limit?: (args: Omit<AutomationLimitArgs, 'settings' | 'dir'>) => Promise<AutomationRoom>
  mint: () => string
  writeMarker: (card: SessionCard) => Promise<DataWrite>
  withdrawMarker: (id: string) => Promise<unknown>
  /** The person's own model and effort for sessions on `agent`, as their sessions start on: what a session starts on where its automation names no model. `caller`'s, for a session started for a teammate. */
  picked: (agent: AgentName, caller?: TeamCaller) => Promise<{ model?: string; effort?: string }>
  /**
   * What a session on `agent` is on, given the model and the effort named for it: those, and for the
   * part nobody named, what the agent runs where nothing is picked, the model the person's agent
   * profile shows as picked. So a session's model is said at its start, never left to the account it starts on.
   */
  startsOn: (agent: AgentName, named: { model?: string; effort?: string }) => Promise<{ model?: string; effort?: string }>
  /**
   * Whose a session is that the words of `login`, on the git host, started: on a computer shared by a
   * team, the teammate they are; the guest they are when the check says they are none of this
   * OpenAgent's people (`guest`). None for this computer's own person, whose sessions are the computer's.
   */
  callerOf?: (login: string, guest: boolean) => Promise<TeamCaller | undefined>
  /** The person a session is for, with their role on the team as it stands now, not as the session's record has it. */
  roleNow?: (caller: TeamCaller) => Promise<TeamCaller>
  /** Start the session's process, detached; resolves once it is spawned. `startedAt` is the start its record keeps, `attached` what the agent is handed with the prompt, `task` the one it is started for and `items` what it works on, either of which it is named after, `branch` the existing branch it works on, `for` what it is for, `automation` the automation's automation, `calledBy` whose words called for it, `startedBy` the same when it is an agent's account, `caller` the teammate the session is for, when those words are a teammate's. */
  spawn: (session: { id: string; prompt: string; startedAt: string; driver: AgentName; model?: string; effort?: string; publish?: Publish; attached?: string; task?: string; items?: string[]; branch?: string; for?: string; automation: string; calledBy?: string; scheduled?: string; startedBy?: string; caller?: TeamCaller; account?: string; gitAccount?: string }) => Promise<void>
  /**
   * Continue an ended session in its own process, with the text it is told and the automation that resumes it, and the plugin whose
   * skill gives the automation, which it goes on with wherever it is (a session of another project, #2770), for whose words when one
   * person's, on the account picked for it; resolves once it is spawned.
   */
  resume: (session: { id: string; text: string; automation: string; plugin?: string; calledBy?: string; account?: string }) => Promise<void>
  /** Whether the scheduler was told to stop while this tick runs: then nothing more is started. */
  stopped?: () => boolean
  log?: (line: string) => void
}

export async function tick(deps: TickDeps): Promise<TickRecord> {
  const at = deps.now().toISOString()
  // A schedule that cannot be read is named on every tick, on or off: nothing else says why a skill's automations are missing.
  const unreadable = deps.schedule.unreadable.map(({ skill, reason, own }): TickDecision => ({ automation: skill, outcome: `${own ? 'unlisted automation' : 'unreadable schedule'}: ${reason}` }))
  const record: TickRecord = { at, decisions: unreadable, schedule: deps.schedule.automations.map(listed) }
  await deps.sweep()
  if (!deps.state.on) return { ...record, note: 'off' }
  if (record.decisions.length === 0 && deps.schedule.automations.length === 0) return { ...record, note: 'no automations in this project' }

  const held = noReadings()
  for (const automation of deps.schedule.automations) record.decisions.push(...(await decisions(deps, automation, held)))
  return record
}

/**
 * Between the minute's ticks: the automations whose skill lets their check run more often (`check-every`)
 * and that `due` says are due again, decided as a tick decides them, with no sweep,
 * which the minute's tick does. Their decisions are no record: the next tick writes every automation's.
 */
export async function glance(deps: TickDeps, due: (automation: Automation) => boolean): Promise<TickDecision[]> {
  if (!deps.state.on) return []
  const held = noReadings()
  const decided: TickDecision[] = []
  for (const automation of deps.schedule.automations) {
    if (automation.checkEvery && due(automation)) decided.push(...(await decisions(deps, automation, held)))
  }
  return decided
}

/** What starting an automation by hand answered: the session it started or resumed, or the decisions that started none, in the tick's own words. */
export type StartedNow = { ok: true; session: LastSession; resumed?: true } | { ok: false; outcome: string }

/**
 * Start one session of an automation now, because a person asked: whatever its switch on this computer,
 * without waiting for its pace, and however near the usage limit is, as for any session a person starts. The
 * rest holds as on a tick: an automation with a check starts only when the check finds work, and its
 * session is handed what the check printed; the cap, where a session's copy starts and whether the
 * agent provider can start are as on a tick. Nothing is swept: the
 * sweep is the scheduler's, and a second sweeper could take a session the scheduler is starting for
 * one that never began.
 *
 * Whoever asked waits for the answer, and a dashboard ends a command that takes too long. So a
 * start that is not ready in time is given up before anything is written: ended after its marker
 * and before its session, the automation would leave a record that says running for a session that never was.
 */
export async function startNow(deps: TickDeps, automation: Automation, clock: () => number = Date.now): Promise<StartedNow> {
  const giveUpAt = clock() + NOW_READY_MS
  const decided = await decide(deps, automation, noReadings(), { late: () => clock() > giveUpAt })
  // An automation with each may start or resume several: the first is the answer, and the rest are on their records.
  const first = decided.find(d => d.started)
  return first?.started ? { ok: true, session: first.started, ...(first.outcome.startsWith('resumed ') ? { resumed: true as const } : {}) } : { ok: false, outcome: decided.map(d => d.outcome).join('; ') }
}

/** What a tick reads once and holds for every automation it decides: each reading spawns the agent's CLI. */
interface Readings {
  /** Per agent provider. */
  readiness: Record<string, DriverReadiness>
  /** The accounts sessions take, per agent provider, and per teammate a session is for ({@link accountsOf}). */
  accounts: Record<string, AgentAccount[]>
  /** How full each account asked about is, per agent provider and account ({@link usageOf}): one that could not be read is not asked again either. */
  usage: Record<string, Promise<readonly UsageWindow[] | undefined>>
}

/** A tick's readings before it asked any. */
const noReadings = (): Readings => ({ readiness: {}, accounts: {}, usage: {} })

/** One line of what was decided for an automation, and the session it started or resumed, as the automation's last session. */
interface Decided extends Pick<TickDecision, 'outcome' | 'item' | 'held'> {
  started?: LastSession
}

/**
 * Decide one automation, and start its session when everything says so: one line, and the session when one
 * started, as the automation's last session. An automation with `each` has a line per item its check prints, and
 * resumes or starts each that can go now. `byHand` is a person asking for a session now: the switch, the
 * pace and the usage limit are not asked, a check asks what is new since a day ago when the automation
 * never started and is switched off here, and a start that is `late` by the time it would be
 * written is given up.
 */
async function decide(deps: TickDeps, automation: Automation, held: Readings, byHand?: { late: () => boolean }): Promise<Decided[]> {
  const asked = await ask(deps, automation, byHand)
  if ('outcome' in asked) return [asked]
  return automation.each ? eachNamed(deps, automation, asked, held, byHand) : [await start(deps, automation, asked, held, byHand)]
}

/** One automation decided, as the lines a tick records of it: each outcome, with the session it started or resumed. */
async function decisions(deps: TickDeps, automation: Automation, held: Readings): Promise<TickDecision[]> {
  return (await decide(deps, automation, held)).map(({ started, ...decided }) => ({ automation: automation.name, ...decided, ...(started ? { session: started.id } : {}) }))
}

/** Whether an automation is due now, and what its check found when it has one: what a start and a resume both go on from. */
type Asked = { now: Date; found?: { stdout: string; lastRun: string } }

/** The questions every automation is asked first, in the cheapest order: can its agent provider run it, is it switched on here, is it due by its pace, does its check find work. */
async function ask(deps: TickDeps, automation: Automation, byHand?: { late: () => boolean }): Promise<Asked | Decided> {
  // An automation with each is asked per item: a session it resumes is on its own agent provider.
  if (!automation.each) {
    // The agent provider the session would be on: this computer's pick, else what the automation's skill is made for.
    // An automation kept on this computer is no skill: a session is handed its text, so no folder and no commit has to hold it.
    const agent = agentInForce(deps.state, automation)
    if (!ableAgents(automation).includes(agent)) return { outcome: notACommandOf(automation, agent) }
  }
  const switchedOn = switchedOnAt(deps.state, automation.name)
  if (switchedOn === undefined && !byHand) return { outcome: 'switched off on this computer' }
  // When the automation is asked about: the start of a session started now. The next check's "since the
  // last start" then begins before this check ran, not the seconds later the session's process began,
  // and nothing that came in between is missed.
  const now = deps.now()
  // The pace in force: this computer's pick, else the skill's; none for an automation its check alone paces.
  const pace = byHand ? undefined : paceInForce(deps.state.paces?.[automation.name], automation)
  const last = pace || automation.when !== undefined ? await deps.lastStart(automation.name) : undefined
  if (pace) {
    // The pace before the check: the records are on disk already, the check spawns a shell.
    const from = dueFrom(pace, last === undefined ? undefined : new Date(last), now, automation.when !== undefined)
    if (now.getTime() < from.getTime()) return { outcome: pace.at ? `not due (next start from ${localStamp(from)}, every ${paceText(pace)})` : `not due (last start ${age(now.getTime() - Date.parse(last!))} ago, every ${paceText(pace)})` }
  }
  // What the check printed, handed to the session it starts: an automation its pace alone starts has none.
  if (automation.when === undefined) return { now }
  // What is new for the check: since its automation last started, or since it was switched on here when that is later.
  const since = lastRunValue(latest(last, switchedOn) ?? neverStartedSince(now))
  // When the automation was switched on here: a check that starts sessions for what is new leaves what came before.
  const on = lastRunValue(switchedOn ?? neverStartedSince(now))
  const checked = await deps.check(automation.when, since, on).catch((err): CheckResult => ({ ok: false, stdout: '', stderr: String(err) }))
  if (!checked.ok) return { outcome: `check failed: ${checkFailure(checked.stderr)}` }
  // What a check that went well says on stderr is for the log: a comment it hands no session, and why (#3037).
  for (const line of checked.stderr.split('\n')) if (line.trim() !== '') deps.log?.(`[scheduler] ${automation.name}: ${line.trim()}`)
  if (!isDue(checked.stdout)) return { outcome: 'not due' }
  return { now, found: { stdout: checked.stdout, lastRun: since } }
}

/**
 * Start one session of an automation that is due: its cap, where a session's copy starts, its agent provider,
 * the usage limit, then its marker and its process. For an item of an automation with `each`, the session is handed
 * the item's words, works on its branch when it names one, and its marker names what it is for:
 * `resumed` are the automation's sessions resumed in this tick, in flight with the rest though no record says so yet.
 */
async function start(deps: TickDeps, automation: Automation, { now, found }: Asked, held: Readings, byHand?: { late: () => boolean }, item?: { start: StartItem; resumed: string[] }): Promise<Decided> {
  // The agent provider the session is on, and its model: this computer's picks, else what the automation's skill is made for, else
  // the person's Default profile's for that agent, else the one the agent runs where nothing is picked. The effort is the one picked
  // here for that model, else that profile's, which goes with its model, else the model's own: an effort is a level of one model. The account is the one picked here, else that profile's, else the one with room that resets first.
  // A session a teammate's words started is theirs, whichever agent account they called (#2671's `@suleimansh-agent` of
  // brillout's is brillout's session): on their own Default profile and accounts, its record and its commits theirs.
  // Someone who is none of this OpenAgent's people is the session's guest: theirs, on this computer's Default profile and accounts.
  // One an agent's account started, nobody asking (an issue it opened), is whoever's added the account, and its record names the account.
  const whose = item?.start.agent ? item.start.person : item?.start.by
  const caller = whose !== undefined ? await deps.callerOf?.(whose, item?.start.guest === true).catch(() => undefined) : undefined
  const agent = agentInForce(deps.state, automation)
  const own = await deps.picked(agent, caller).catch(() => ({}) as { model?: string; effort?: string })
  const named = modelInForce(deps.state, automation, agent)
  const profiled = named ?? own.model
  const hard = effortInForce(deps.state, automation.name, agent, named) ?? (profiled === own.model ? own.effort : undefined)
  // Where nobody named one, the model and the level the agent profile's page shows as picked (#3128).
  const asNamed = { ...(profiled !== undefined ? { model: profiled } : {}), ...(hard !== undefined ? { effort: hard } : {}) }
  const { model, effort } = await deps.startsOn(agent, asNamed).catch(() => asNamed)
  // An account picked here for the automation that the teammate may not use is not their session's.
  const picked = accountInForce(deps.state, automation.name, agent)
  const account = picked !== undefined && caller !== undefined && !(await accountsOf(deps, held, agent, caller)).some(a => a.name === picked) ? undefined : picked
  if (item && !ableAgents(automation).includes(agent)) return { outcome: notACommandOf(automation, agent) }
  // The cap in force: this computer's number for the automation, else the skill's, held against its sessions in flight.
  const cap = capInForce(deps.state, automation)
  const running = [...(await deps.inFlight(automation.name)).map(describe), ...(item?.resumed ?? [])]
  if (running.length >= cap) return { outcome: capReached(running), held: 'busy' }
  // A session's copy starts from the project's published commit, not from the files here: a skill
  // that is not there is no command to the agent. Asked only now, when a session would start: it fetches.
  // A plugin's skill is linked into the copy by the session itself.
  if (automation.text === undefined && automation.plugin === undefined) {
    const start = await deps.atStart(skillFile(automation, skillsDirFor(automation, agent)))
    if (!start.there) return { outcome: `not on ${start.ref}${start.reached ? '' : ' as this clone last saw it'}: a session's copy starts from ${start.ref}, and the automation's skill is not there` }
  }
  const may = await mayStart(deps, agent, model, held, { byHand, only: account, caller, direct: item?.start.direct })
  if ('reason' in may) return notNow(may)
  // So may a person's switch: the check and the readings take seconds, and an automation switched off or removed meanwhile starts nothing.
  if (!byHand && !(await deps.stillOn(automation.name))) return { outcome: 'switched off on this computer' }
  if (byHand?.late()) return { outcome: lateOutcome() }
  const id = deps.mint()
  const prompt = promptOf(automation)
  // A skill's session is handed what its check found, an item's session its words; an automation kept on this computer, its text first.
  const said = item && found ? { ...found, stdout: item.start.text } : found
  const attached = automation.text !== undefined ? ownAttached(automation.text, said) : said ? checkFound(said.stdout, said.lastRun) : undefined
  // What an automation with `takes` lists: the first, the task its session works, or all, what its skill works on.
  const taken = automation.takes !== undefined && found ? takenTasks(found.stdout, automation.takes) : undefined
  const tasks = taken === undefined ? {} : automation.takes === 'first' ? { task: taken[0]! } : { items: taken }
  // The publish level in force, this computer's pick, else the skill's, goes on the marker and to the session: the agent is told it after its prompt.
  const level = publishInForce(deps.state, automation)
  const publish = level !== undefined ? { publish: level } : {}
  // Whom it is for goes on its marker too: a session is recorded where its marker sits, the teammate's folder.
  // A session nobody asked for, neither a person's press nor someone's words, is the scheduler's own: the sidebar shows its clock.
  const unasked = !byHand && item?.start.by === undefined
  const startedBy = item?.start.agent ? item.start.by : undefined
  const mark: RunnerMark = { host: deps.host, ...publish, ...(item ? { for: item.start.for } : {}), ...(item?.start.gitAccount !== undefined ? { gitAccount: item.start.gitAccount } : {}), ...(caller !== undefined ? { startedFor: caller } : {}), ...(unasked ? { scheduled: automation.name } : {}), ...(startedBy !== undefined ? { startedBy } : {}) }
  const marked = await deps.writeMarker(markerCard({ id, startedAt: now.toISOString(), prompt, driver: agent, ...(model !== undefined ? { model } : {}), mark }))
  if (!marked.ok) {
    // Whatever of it was written is taken back, so no record says running for a session that never was.
    await deps.withdrawMarker(id)
    return { outcome: `not started: its record could not be written: ${marked.error}` }
  }
  // Both processes' markers may have landed. The cap is the first `cap` ids in time order;
  // a marker ranked past it is withdrawn by the one that wrote it.
  const after = await deps.inFlight(automation.name)
  const rank = after.map(card => card.id).sort().indexOf(id)
  if (rank < 0) {
    // The marker is no longer a running one: another process of this computer swept it, as a session that never began, before this one started it.
    await deps.withdrawMarker(id)
    return { outcome: 'not started: its record was closed before the session began' }
  }
  if (rank + (item?.resumed.length ?? 0) >= cap) {
    await deps.withdrawMarker(id)
    return { outcome: capReached([...after.filter(c => c.id !== id).map(describe), ...(item?.resumed ?? [])]), held: 'busy' }
  }
  // One session for what an item names, as each account: the first marker in time order keeps it.
  const sameAccount = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase()
  const first = item && after.filter(card => runnerMark(card)?.for === item.start.for && sameAccount(runnerMark(card)?.gitAccount, item.start.gitAccount)).map(card => card.id).sort()[0]
  if (first !== undefined && first !== id) {
    await deps.withdrawMarker(id)
    return { outcome: `session ${first} is already working on ${item!.start.for}` }
  }
  try {
    await deps.spawn({ id, prompt, startedAt: now.toISOString(), driver: agent, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}), ...publish, ...(attached !== undefined ? { attached } : {}), ...tasks, ...(item?.start.branch !== undefined ? { branch: item.start.branch } : {}), ...(item ? { for: item.start.for } : {}), automation: automation.name, ...(item?.start.by !== undefined ? { calledBy: item.start.by } : {}), ...(unasked ? { scheduled: automation.name } : {}), ...(startedBy !== undefined ? { startedBy } : {}), ...(caller !== undefined ? { caller } : {}), ...(item?.start.gitAccount !== undefined ? { gitAccount: item.start.gitAccount } : {}), ...(may.account !== undefined ? { account: may.account } : account !== undefined ? { account } : {}) })
    return { outcome: `started ${id}`, started: { id, at: now.toISOString() } }
  } catch (err) {
    // No record says running for a session that never was.
    await deps.withdrawMarker(id)
    return { outcome: `could not start: ${err instanceof Error ? err.message : String(err)}` }
  }
}

/**
 * Each item an automation's check printed, one line each: the sessions it names resumed first, then a session
 * started for each new thing it names. A session goes on with the agent provider, model and publish
 * level its record names, so readiness and the usage limit are asked per session, for its own agent and
 * model, the limit not for a person's direct instruction; one that cannot go now says why, and its check
 * names it again at a later tick. Only this
 * computer's sessions, and none still running. The cap counts the automation's sessions in flight, those resumed
 * in this tick with them: their records say running only once their own process wrote them.
 */
async function eachNamed(deps: TickDeps, automation: Automation, asked: Asked, held: Readings, byHand?: { late: () => boolean }): Promise<Decided[]> {
  const { now, found } = asked
  const named = eachItems(found!.stdout)
  if (typeof named === 'string') return [{ outcome: `check printed no list of sessions: ${named}` }]
  const cap = capInForce(deps.state, automation)
  const running = (await deps.inFlight(automation.name)).map(describe)
  const resumed: string[] = []
  const decided: Decided[] = []
  for (const { session, text, by, direct } of named.resumes) {
    const why = await whyNot(session, direct)
    if ('outcome' in why) {
      decided.push({ ...why, outcome: `session ${session} not resumed: ${why.outcome}`, item: session })
      continue
    }
    try {
      await deps.resume({ id: session, text: resumeText(automation, text, found!.lastRun), automation: automation.name, ...(automation.plugin !== undefined ? { plugin: automation.plugin } : {}), ...(by !== undefined ? { calledBy: by } : {}), ...(why.account !== undefined ? { account: why.account } : {}) })
      running.push(session)
      resumed.push(session)
      decided.push({ outcome: `resumed ${session}`, started: { id: session, at: now.toISOString() } })
    } catch (err) {
      decided.push({ outcome: `session ${session} not resumed: ${err instanceof Error ? err.message : String(err)}`, item: session })
    }
  }
  for (const item of named.starts) {
    const outcome = await start(deps, automation, asked, held, byHand, { start: item, resumed })
    decided.push(outcome.started ? outcome : { ...outcome, outcome: `no session for ${item.for}: ${outcome.outcome}`, item: item.for })
  }
  return decided

  /** Why the session cannot be resumed now, or the account it goes on with. */
  async function whyNot(session: string, direct: true | undefined): Promise<Decided | { account?: string }> {
    const card = await deps.findSession(session)
    if (!card) return { outcome: 'the session was not found' }
    const mark = runnerMark(card)
    if (!mark) return { outcome: 'OpenAgent did not start the session' }
    if (mark.host !== deps.host) return { outcome: `the session is on another computer, ${mark.host}` }
    if (card.status === 'running' || card.status === 'paused' || (await deps.busy(session))) return { outcome: 'the session is still running' }
    const agent = card.driver ?? DEFAULT_AGENT
    if (!isAgent(agent)) return { outcome: `the session runs on ${agent}, which OpenAgent cannot start` }
    if (!ableAgents(automation).includes(agent)) return { outcome: notACommandOf(automation, agent) }
    if (running.length >= cap) return { outcome: capReached(running), held: 'busy' }
    const may = await mayGoOn(deps, card, agent, held, { byHand, direct })
    if ('reason' in may) return notNow(may)
    if (!byHand && !(await deps.stillOn(automation.name))) return { outcome: 'switched off on this computer' }
    if (byHand?.late()) return { outcome: lateOutcome() }
    return may
  }
}

/** Why a session may not go now, and what holds it back when that alone does. */
interface NotNow {
  reason: string
  held?: Held
}

/** A session that may not go now, as it is decided. */
const notNow = ({ reason, held }: NotNow): Decided => ({ outcome: reason, ...(held !== undefined ? { held } : {}) })

/** What {@link mayStart} asks. */
export type MayStartDeps = Pick<TickDeps, 'now' | 'ready' | 'accounts' | 'usage' | 'limit' | 'roleNow' | 'stopped'>

/**
 * Whether the session of `card`, on `agent`, may go on now, as {@link mayStart} says: for the person its record names, in
 * their role now, whoever's words wake it, so on their accounts.
 */
export async function mayGoOn(deps: MayStartDeps, card: SessionCard, agent: AgentName, held: Readings = noReadings(), how: { byHand?: { late: () => boolean } | undefined; direct?: true | undefined } = {}): Promise<NotNow | { account?: string }> {
  const mark = runnerMark(card)
  const person = mark?.startedFor && ((await deps.roleNow?.(mark.startedFor)) ?? mark.startedFor)
  return mayStart(deps, agent, card.model, held, { ...how, caller: person, profile: mark?.profile })
}

/**
 * Whether a session on `agent` and `model` may go now: the agent can start, and, but for a session a
 * person asked for by hand, an account is not at its limit, the plugins that limit automations let it
 * go, and the scheduler was not stopped. The reason when not; else the account the session goes on,
 * where one is picked for it. A `direct` instruction is a person's own, so those plugins are not asked
 * (#3468: a comment to an agent waited two hours for them).
 * `only` is the account a person picked for the automation: that account
 * alone, and one this computer no longer has starts nothing, rather than another account the
 * person did not pick. `profile` is the agent profile the session is on, Default when unsaid.
 */
async function mayStart(deps: MayStartDeps, agent: AgentName, model: string | undefined, held: Readings, { byHand, only, caller, profile, direct }: { byHand?: { late: () => boolean } | undefined; only?: string | undefined; caller?: TeamCaller | undefined; profile?: string | undefined; direct?: true | undefined }): Promise<NotNow | { account?: string }> {
  // Read once per tick for each person and agent profile, and only now: it spawns the agent's CLI.
  const readiness = (held.readiness[JSON.stringify([agent, caller?.login.toLowerCase() ?? null, profile ?? null])] ??= await deps.ready(agent, { caller, profile }))
  if (readiness.problems.length > 0) return { reason: `not ready: ${readiness.problems.join(' ')}`, held: 'not-ready' }
  if (byHand) return {}
  const now = deps.now().getTime()
  const all = await accountsOf(deps, held, agent, caller)
  if (caller !== undefined && all.length === 0 && deps.accounts !== undefined) return { reason: `no ${AGENT_LABELS[agent]} account on this computer is @${caller.login}'s or shared with the team`, held: 'not-ready' }
  const accounts = only === undefined ? all : all.filter(a => a.name === only)
  if (only !== undefined && accounts.length === 0 && all.length > 0) return { reason: `this computer has no ${AGENT_LABELS[agent]} account named ${only}: pick another with Edit`, held: 'not-ready' }
  const free = accounts.filter(a => !isLimited(a, now))
  if (accounts.length > 0 && free.length === 0) return { reason: `usage limit: ${accounts.length === 1 ? `${accounts[0]!.name} is` : `every ${AGENT_LABELS[agent]} account is`} at its limit (${accounts.map(a => `${a.name} ${a.refused !== undefined ? `refused, next try in` : 'free again in'} ${freesIn(a.limitedUntil!, now)}`).join('; ')})`, held: 'account-limit' }
  const room = (direct ? undefined : await deps.limit?.({ agent, ...(model !== undefined ? { model } : {}), accounts: free, usage: account => usageOf(deps, held, agent, account), everyAccount: () => everyAccountOf(deps, held, caller), now })) ?? {}
  if ('reason' in room) return { reason: `automation limit: ${room.reason}`, held: 'automation-limit' }
  // Several accounts, or an added one alone (a project's own one): the session is told which, the one a limit named, else the first free one, as a person's session takes it. The person's own login alone is named to no session.
  const several = accounts.length >= 2 || accounts[0]?.login !== undefined
  const account = several ? (room.account ?? free[0]?.name) : undefined
  // The stop may have come in during the readings above: a stopped scheduler starts nothing.
  if (deps.stopped?.()) return { reason: 'not started: the scheduler was stopped' }
  return account !== undefined ? { account } : {}
}

/** The accounts a session on `agent` takes, for `caller` when it is a teammate's: read once a tick. */
async function accountsOf(deps: MayStartDeps, held: Readings, agent: AgentName, caller?: TeamCaller): Promise<AgentAccount[]> {
  const key = caller !== undefined ? `${agent}@${caller.login.toLowerCase()}` : agent
  return (held.accounts[key] ??= (await deps.accounts?.(agent, caller)) ?? [])
}

/** The accounts sessions take, for `caller` when it is a teammate's, of every agent provider: each list read once a tick, and how full one is only when asked. */
async function everyAccountOf(deps: MayStartDeps, held: Readings, caller?: TeamCaller): Promise<AutomationAccount[]> {
  const lists = await Promise.all(AGENTS.map(async agent => (await accountsOf(deps, held, agent, caller)).map(account => ({ agent, account, usage: () => usageOf(deps, held, agent, account) }))))
  return lists.flat()
}

/** How full an account of `agent` is: read once a tick. */
function usageOf(deps: MayStartDeps, held: Readings, agent: AgentName, account: AgentAccount): Promise<readonly UsageWindow[] | undefined> {
  return (held.usage[`${agent}/${account.name}`] ??= deps.usage(agent, account))
}

function notACommandOf(automation: Automation, agent: AgentName): string {
  return `not an automation of ${AGENT_LABELS[agent]}: its skill is only under ${automation.dirs.join(' and ')}, not ${skillsDirsOf(agent)}`
}

/** Why an automation's cap holds a session back: how many of its sessions are in flight, and which. */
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

function describe(card: SessionCard): string {
  const host = runnerMark(card)?.host
  return host ? `${card.id} on ${host}` : card.id
}

export type { TickDecision }
