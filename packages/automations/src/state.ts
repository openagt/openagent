import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { SESSION_ID_ENV } from '@openagt/sessions/folder'
import type { Settings } from '@openagt/plugins'
import type { SwitchedOnBy } from './automation-picks.js'
import { callerFromEnv } from '@openagt/team'
import { excludeFromGit, nodeGitRunner, type GitRunner } from '@openagt/git'
import { writeFileWhole } from '@openagt/local-data'
import type { Publish } from '@openagt/sessions'
import { DEFAULT_AGENT, DEFAULT_PUBLISH, STATE_DIR, STATE_FILE, isAgent, isAgents, isTime, type AgentName } from './names.js'
import { ableAgents, homeAgent, type Automation } from './schedule.js'
import { sinceNow, type PacePick } from './pace.js'
import { readPicks, samePicks, savePicks } from './picks.js'

/**
 * The tool's state (#1774): one JSON file under `.scheduler/` at the repository root,
 * written by the tool and read by anyone — a dashboard shows it as it is. Per user, never
 * tracked: the directory is hidden through the repository's exclude file, the way `.branches/`
 * is, so no tracked file changes and nothing rides a sweeping `git add -A`.
 *
 * What is here is what would otherwise live in a process's memory: whether the scheduler is on,
 * whether it should outlive whatever started it, the number of agents at once, the agent provider, model, effort and account a person set for an automation here, how far this computer's sessions of an automation publish where a person picked it, the pid of the scheduler's own process when one runs, and the last tick with what it
 * decided per automation. A restart loses nothing. Which automations this computer switched on, and the
 * pace a person set for one here, are OpenAgent's settings (`picks.ts`): the state as read and
 * written holds them, and the file does not.
 */

/** What the tick decided for one automation. */
export interface TickDecision {
  automation: string
  /** One line, for a person: `started`, `not due`, `cap reached (…)`, `usage limit: …`, `automation limit: …`, … */
  outcome: string
  /** The session's id, when one was started or resumed. */
  session?: string
  /** What an item of an automation with `each` is, when none was started or resumed for it: what the session was to be for, or the session to resume. */
  item?: string
  /** What held it back, when it waits for that alone: the outcome in a word a plugin can act on, with no account named. */
  held?: Held
}

/**
 * What holds a session back that an automation has work for: as many of its sessions work as may at once (`busy`), a plugin
 * that limits unattended work (`automation-limit`), every account of its agent provider at its own limit (`account-limit`), or an
 * agent provider that cannot start, such as one signed out (`not-ready`).
 */
export type Held = 'busy' | 'automation-limit' | 'account-limit' | 'not-ready'

/** One automation of the schedule as the tick read it, for a dashboard to list with its switch. */
export interface ListedAutomation {
  automation: string
  /** How often at most, as written (`1d`). */
  every?: string
  /** The check, when the skill gives one. */
  when?: string
  /** What the check waits for, in one plain line, when the skill gives one. */
  waitsFor?: string
  /** How often the check runs between the minute's ticks, as written (`15s`), when the skill says. */
  checkEvery?: string
  /** What the automation's skill does, in the skill's own words, when it says. */
  description?: string
  /** Whether the automation's check prints one item per session: a session it resumes, on that session's own agent provider and model, or what a new session is for. */
  each?: true
  /** How many sessions of the automation its skill lets be in flight at once, when it is more than one. */
  agents?: number
  /** Whether it is an automation a person keeps on this computer alone, not a skill of the project. */
  onThisComputer?: true
  /** Whether it is a person's own automation as the tool wrote it: `show`, `edit` and `remove` take it. */
  editable?: true
  /** The plugin whose skill schedules the automation, for one of a plugin's skills, not the project's. */
  plugin?: string
  /** That plugin as a person reads it, for an automation that comes and goes with it and has no switch of its own. */
  withPlugin?: string
  /** How its sessions end, in one line, for an automation whose sessions publish nothing a person picks. */
  finishes?: string
  /** The agent provider the automation is made for: the one its skill names, else Claude Code when it can run the automation, else the one that can. */
  agent: AgentName
  /** The model its skill names, when it names one. */
  model?: string
  /** The agent provider that model is a model of: the one the skill names, Claude Code when it names none. Said with the model. */
  modelAgent?: AgentName
  /** The agent providers that can run the automation: those whose own skills folder holds its skill; every one for an automation kept on this computer. */
  able: AgentName[]
}

/** An automation as a dashboard lists it: what its skill says; not this computer's switch or picks, which the state carries, nor its sessions, which the records do. */
export function listed(automation: Automation): ListedAutomation {
  return { automation: automation.name, ...(automation.each ? { each: true as const } : {}), ...(automation.every ? { every: automation.every.text } : {}), ...(automation.when !== undefined ? { when: automation.when } : {}), ...(automation.waitsFor !== undefined ? { waitsFor: automation.waitsFor } : {}), ...(automation.checkEvery ? { checkEvery: automation.checkEvery.text } : {}), ...(automation.description !== undefined ? { description: automation.description } : {}), ...(automation.cap > 1 ? { agents: automation.cap } : {}), ...(automation.text !== undefined ? { onThisComputer: true as const } : {}), ...(automation.editable ? { editable: true as const } : {}), ...(automation.plugin !== undefined ? { plugin: automation.plugin } : {}), ...(automation.withPlugin !== undefined ? { withPlugin: automation.withPlugin } : {}), ...(automation.finishes !== undefined ? { finishes: automation.finishes } : {}), agent: homeAgent(automation), ...(automation.model !== undefined ? { model: automation.model, modelAgent: automation.agent ?? DEFAULT_AGENT } : {}), able: ableAgents(automation) }
}

/** One tick as the state remembers it. */
export interface TickRecord {
  /** ISO timestamp. */
  at: string
  decisions: TickDecision[]
  /** The schedule's automations, as this tick read them. */
  schedule: ListedAutomation[]
  /** Why the tick decided nothing for the automations, when it could not: the scheduler is off, no skill schedules an automation, the pull failed. */
  note?: string
}

export interface State {
  /** Whether ticks start agents. Off is the default: nothing runs until a person says so. */
  on: boolean
  /** Whether the scheduler's process outlives whatever started it. Read by `stop --unless-keep-alive` only, the line a dashboard runs when it closes. */
  keepAlive: boolean
  /** The automations this computer switched on, each with when it was, ISO, kept in OpenAgent's settings. Every automation starts switched off: a skill that arrives in a project starts no agent by itself. */
  switches?: Record<string, string>
  /** Who switched each of those on, kept with it; none for a switch from before it was kept. */
  switchedBy?: Record<string, SwitchedOnBy>
  /** This computer's publish pick per automation. */
  publishes?: Record<string, PublishPick>
  /** This computer's pace per automation, kept in OpenAgent's settings, only where a person set one: an automation without one runs at its skill's pace. */
  paces?: Record<string, PacePick>
  /** This computer's number of sessions of an automation in flight at once, kept only where a person set one: an automation without one has its skill's number. */
  agents?: Record<string, number>
  /** The agent provider this computer's sessions of an automation are on, kept only where a person picked one: an automation without one is on the agent its skill is made for. */
  runsOn?: Record<string, AgentName>
  /** The model this computer's sessions of an automation start on, kept only where a person picked one, with the agent provider it was picked for: a model is one agent's, and the pick holds only while the automation runs on that agent. */
  models?: Record<string, ModelPick>
  /** How hard this computer's sessions of an automation think, kept only where a person picked a level, with the agent provider and the model it was picked for: a level is one model's, and the pick holds only while the automation runs on that model. */
  efforts?: Record<string, EffortPick>
  /** The account of its agent provider's this computer's sessions of an automation start on, kept only where a person picked one, with the agent it is an account of: an automation without one starts on whichever of the agent's accounts has room. */
  accounts?: Record<string, AccountPick>
  /** The scheduler's own process, while `start` has one running. */
  pid?: number
  /** When that process started, ISO. */
  startedAt?: string
  lastTick?: TickRecord
}

/**
 * A person's pick of how an automation's sessions end on their computer: their pull request opened,
 * or every one set to merge by itself once its checks pass, unreviewed. Opened, it merges by itself
 * only where a skill of the session allows it: what the scheduler knows nothing of.
 */
export type PublishPick = Extract<Publish, 'pr' | 'merge'>

export const PUBLISH_PICKS: readonly PublishPick[] = ['pr', 'merge']

/** A person's pick of a model for one automation: the model's id, and the agent provider it is a model of. */
export interface ModelPick {
  agent: AgentName
  model: string
}

/** A person's pick of how hard one automation's sessions think: a level of one model of one agent provider. */
export interface EffortPick {
  agent: AgentName
  model: string
  effort: string
}

/** A person's pick of the account one automation's sessions start on: an account of one agent provider's, by its name. */
export interface AccountPick {
  agent: AgentName
  account: string
}

/** The state with what the scheduler keeps in it for itself: when a tick last started each automation here, ISO, also once its session was deleted, which is no reason to start it again. */
export type KeptState = State & { starts?: Record<string, string> }

/** Where the state keeps what a person set for one automation on this computer, and when it last started, each a map by automation. */
const PICKS = ['switches', 'switchedBy', 'publishes', 'paces', 'agents', 'runsOn', 'models', 'efforts', 'accounts', 'starts'] as const

/** The state with when `tick` started each automation it started a session of. */
export function withStarts(state: KeptState, { at, decisions }: Pick<TickRecord, 'at' | 'decisions'>): KeptState {
  return decisions.reduce((kept, { automation, session }) => (session === undefined ? kept : withPick(kept, 'starts', automation, at)), state)
}

/** One of the maps the state keeps a person's picks for an automation in. */
export type PickKey = (typeof PICKS)[number]

export const DEFAULT_STATE: State = { on: false, keepAlive: false }

export function stateDir(repo: string): string {
  return join(repo, STATE_DIR)
}

export function statePath(repo: string): string {
  return join(stateDir(repo), STATE_FILE)
}

/**
 * The state as written, defaults filled in, with this computer's switches and paces, kept in
 * `settings` ({@link readPicks}); the default state when there is none or it does not parse.
 */
export async function readState(repo: string, settings: Settings | undefined): Promise<State> {
  const [file, picks] = await Promise.all([readStateFile(repo), readPicks(repo, settings)])
  return { ...file, ...picks }
}

/** What the state file holds: a switch or a pace written into it switches nothing, since this computer's are OpenAgent's settings. */
async function readStateFile(repo: string): Promise<State> {
  const raw = await readFile(statePath(repo), 'utf8').catch(() => undefined)
  if (raw === undefined) return { ...DEFAULT_STATE }
  try {
    const parsed = JSON.parse(raw) as Partial<State>
    // The scheduler's own model, which its sessions once started on, is gone: they start on the person's pick.
    // Nor the one spend offset every account once had: where automations stop is the automation-usage-limit plugin's.
    const { switches: _switches, switchedBy: _switchedBy, paces: _paces, model: _model, spendOffset: _spendOffset, ...kept } = (parsed && typeof parsed === 'object' ? parsed : {}) as Partial<State> & { model?: unknown; spendOffset?: unknown }
    return { ...DEFAULT_STATE, ...kept }
  } catch {
    return { ...DEFAULT_STATE }
  }
}

/**
 * Write the state: its switches and paces to the settings, where they changed from `before` (always,
 * with none given), the rest to the file. The first write also hides the directory from git; that is
 * best-effort, since a repository whose exclude file cannot be written still has a scheduler. A project's
 * folder that is gone, moved or deleted, is not made again for it: the write fails.
 */
export async function writeState(repo: string, settings: Settings | undefined, state: State, git: GitRunner = nodeGitRunner(), before?: State): Promise<void> {
  const { switches, switchedBy, paces, ...file } = state
  if (!before || !samePicks(before, state)) await savePicks(repo, settings, { ...(switches ? { switches } : {}), ...(switchedBy ? { switchedBy } : {}), ...(paces ? { paces } : {}) })
  await excludeFromGit(repo, `/${STATE_DIR}`, undefined, git).catch(() => {})
  await stat(repo)
  await writeFileWhole(statePath(repo), JSON.stringify(file, null, 2) + '\n')
}

/**
 * The state without the scheduler's process, when that process is `pid`; unchanged otherwise. A
 * scheduler ending must not clear a pid another scheduler wrote meanwhile: an OpenAgent that stops
 * stops one and the next OpenAgent starts another while the first still finishes its tick.
 */
export function withoutPid(state: State, pid: number): State {
  if (state.pid !== pid) return state
  const { pid: _pid, startedAt: _startedAt, ...rest } = state
  return rest
}

/**
 * The state with one automation's pick in `key` set, or taken back when there is none: the automation
 * then follows its skill again, or is off. Only what a person set is kept, so a map left empty goes
 * and a pick taken back leaves no trace. The state itself is answered when there is nothing to
 * take back, so a caller can tell there is nothing to write.
 */
export function withPick<K extends PickKey>(state: KeptState, key: K, automation: string, pick: NonNullable<KeptState[K]>[string] | undefined): KeptState {
  const picks: Record<string, unknown> = state[key] ?? {}
  if (pick === undefined && !Object.hasOwn(picks, automation)) return state
  const { [automation]: _previous, ...others } = picks
  const kept = pick === undefined ? others : { ...picks, [automation]: pick }
  const next = { ...state }
  if (Object.keys(kept).length) Object.assign(next, { [key]: kept })
  else delete next[key]
  return next
}

/**
 * The state with nothing of one automation left: its switch, its publish pick, its pace, its number
 * of agents, its agent provider, its model, its effort and its account. What an automation saved anew under a name starts from: a switch left on for an
 * automation of that name that is gone would start the new one unasked.
 */
export function withoutAutomation(state: KeptState, automation: string): KeptState {
  return PICKS.reduce((rest, key) => withPick(rest, key, automation, undefined), state)
}

/**
 * The state with an automation off the last tick's record: the schedule it read and what it decided.
 * For an automation removed since that tick, so whoever lists the record's automations, a dashboard,
 * stops listing it at once and not a tick later. The state itself is answered when the record
 * names no such automation.
 */
export function withoutListed(state: State, automation: string): State {
  const tick = state.lastTick
  if (!tick || !(tick.schedule.some(c => c.automation === automation) || tick.decisions.some(d => d.automation === automation))) return state
  return { ...state, lastTick: { ...tick, schedule: tick.schedule.filter(c => c.automation !== automation), decisions: tick.decisions.filter(d => d.automation !== automation) } }
}

/**
 * The names whose picks on this computer go before a tick: an automation kept here that the last
 * tick listed and whose file is gone now (removed or renamed), and a name a skill and an
 * automation kept here both have. A switch left under such a name would otherwise start whatever
 * takes the name next: a skill of the project, which starts no agent before a person switches it on.
 * An automation whose file is still there keeps its picks, also while a slip in the file keeps it
 * off the list.
 */
export function namesGivenUp(lastTick: TickRecord | undefined, schedule: { automations: { name: string; text?: string }[]; unreadable?: { skill: string; own?: true }[]; clashes?: string[] }): string[] {
  const kept = new Set([...schedule.automations.filter(c => c.text !== undefined).map(c => c.name), ...(schedule.unreadable ?? []).filter(u => u.own).map(u => u.skill)])
  const gone = (lastTick?.schedule ?? []).filter(c => c.onThisComputer === true && !kept.has(c.automation)).map(c => c.automation)
  return [...new Set([...gone, ...(schedule.clashes ?? [])])]
}

/** The state with nothing left under a name: the picks of the automation of that name, and of every automation that is that name and a word (`triage quick`). */
export function withoutName(state: KeptState, name: string): KeptState {
  const named = PICKS.flatMap(key => Object.keys(state[key] ?? {})).filter(automation => automation.split(' ')[0] === name)
  return named.reduce(withoutAutomation, state)
}

/** When a person switched an automation on on this computer, ISO; nothing for an automation that is off. The state is a file a person may edit: anything but a time is off. */
export function switchedOnAt(state: State, automation: string): string | undefined {
  const at = state.switches?.[automation]
  return isTime(at) ? at : undefined
}

/** Whether an automation runs on this computer: only where a person switched it on. */
export function isSwitchedOn(state: State, automation: string): boolean {
  return switchedOnAt(state, automation) !== undefined
}

/** Who switched an automation on on this computer; nothing for one that is off, or one switched on before who was kept. */
export function switchedOnBy(state: State, automation: string): SwitchedOnBy | undefined {
  return isSwitchedOn(state, automation) ? state.switchedBy?.[automation] : undefined
}

/**
 * The state with an automation switched on at `now`, by `by`. The switch keeps when: a check of an automation that
 * never started asks what is new since then. A time of day of its pace counts from now on: an automation
 * switched on after its time waits for the next one, as when the time was picked. An automation
 * already on is left as it is, so switching it on twice does not put a missed time off, nor say
 * someone else switched it on.
 */
export function withSwitchedOn(state: State, automation: string, now: Date, by: SwitchedOnBy): State {
  if (isSwitchedOn(state, automation)) return state
  const on = withPick(withPick(state, 'switches', automation, now.toISOString()), 'switchedBy', automation, by)
  return withPick(on, 'paces', automation, sinceNow(state.paces?.[automation], now))
}

/**
 * Who switches an automation on from a process with the environment `env`: the teammate it runs for on a
 * computer shared by a team (`OPENAGENT_CALLER`), and the session whose agent runs it (`OPENAGENT_SESSION_ID`). On a
 * computer of one person, the person's own switch names nobody: it is theirs.
 */
export function switcherOf(env: NodeJS.ProcessEnv = process.env): SwitchedOnBy {
  const caller = callerFromEnv(env)
  const agent = env[SESSION_ID_ENV]
  return { ...(caller ? { login: caller.login, ...(caller.name !== undefined ? { name: caller.name } : {}) } : {}), ...(agent ? { agent } : {}) }
}

/** The state with an automation switched off, who switched it on going with its switch. */
export function withSwitchedOff(state: State, automation: string): State {
  return withPick(withPick(state, 'switches', automation, undefined), 'switchedBy', automation, undefined)
}

/**
 * The state with a pace picked for an automation at `now`: whenever there is work, or an interval, with
 * a time of day when it has one. The same interval and time picked again is the same pick: when it
 * was made stays, so a time that was missed is still due.
 */
export function withPacePicked(state: State, automation: string, pace: { work: true } | { every: string; at?: string }, now: Date): State {
  if ('work' in pace) return withPick(state, 'paces', automation, pace)
  const before = state.paces?.[automation]
  const same = typeof before === 'object' && before !== null && 'every' in before && before.every === pace.every && before.at === pace.at && typeof before.since === 'string'
  return withPick(state, 'paces', automation, { ...pace, since: same ? before.since : now.toISOString() })
}

/**
 * How far a session of an automation publishes on this computer: none for an automation whose skill says how
 * its sessions finish; else what a person picked here, else a pull request. The state is a
 * file a person may edit: a word that is no pick is no pick.
 */
export function publishInForce(state: State, automation: Pick<Automation, 'name' | 'finishes'>): PublishPick | undefined {
  if (automation.finishes !== undefined) return undefined
  const pick = state.publishes?.[automation.name]
  return pick !== undefined && PUBLISH_PICKS.includes(pick) ? pick : DEFAULT_PUBLISH
}

/**
 * How many sessions of an automation may be in flight at once, as this computer counts: the number a
 * person set here, else the skill's. The count it is held against is the automation's sessions. The
 * state is a file a person may edit: a value that is no such number is no number set.
 */
export function capInForce(state: State, automation: { name: string; cap: number }): number {
  const own = state.agents?.[automation.name]
  return isAgents(own) ? own : automation.cap
}

/**
 * The agent provider a session of an automation is on, on this computer: the one a person picked here, else
 * the one the automation is made for ({@link homeAgent}). The state is a file a person may edit: a
 * word that names no agent is no pick.
 */
export function agentInForce(state: State, automation: Pick<Automation, 'name' | 'agent' | 'dirs' | 'text'>): AgentName {
  const pick = state.runsOn?.[automation.name]
  return isAgent(pick) ? pick : homeAgent(automation)
}

/**
 * The model the automation names for a session of it on this computer, given the agent it is on: the one a
 * person picked here for that agent; else the one its skill names for that agent
 * ({@link Automation.model}). None: the session starts on the person's Default profile's for that agent,
 * as their sessions do. A pick made for another agent is no pick: the agent an automation runs on can
 * change without a person's doing, when its skill comes to name one or reaches another agent's folder.
 */
export function modelInForce(state: State, automation: Pick<Automation, 'name' | 'agent' | 'model'>, agent: AgentName): string | undefined {
  const pick = state.models?.[automation.name]
  if (pick && typeof pick === 'object' && pick.agent === agent && typeof pick.model === 'string' && pick.model.trim()) return pick.model
  return automation.model !== undefined && agent === (automation.agent ?? DEFAULT_AGENT) ? automation.model : undefined
}

/**
 * The effort a person picked here for a session of an automation, given the agent it is on and the model
 * the automation names for it ({@link modelInForce}); none where they picked none for that model of
 * that agent: the session then thinks as hard as the person's Default profile says, with its own model, else
 * as its model does by default. The state is a file a person may edit: a pick that is not one is none.
 */
export function effortInForce(state: State, automation: string, agent: AgentName, model: string | undefined): string | undefined {
  const pick = state.efforts?.[automation]
  if (model === undefined || !pick || typeof pick !== 'object' || pick.agent !== agent || pick.model !== model) return undefined
  return typeof pick.effort === 'string' && pick.effort.trim() ? pick.effort : undefined
}

/**
 * The account a person picked here for the sessions of an automation on `agent`; none where they picked
 * none for that agent: the session then starts on whichever of the agent's accounts has room. The
 * state is a file a person may edit: a pick that is not one is none.
 */
export function accountInForce(state: State, automation: string, agent: AgentName): string | undefined {
  const pick = state.accounts?.[automation]
  if (!pick || typeof pick !== 'object' || pick.agent !== agent) return undefined
  return typeof pick.account === 'string' && pick.account.trim() ? pick.account : undefined
}

/** The state with the agent provider of one automation picked, or the pick taken back when there is none. The model, the effort and the account picked for the automation go with it either way: each is one agent's. */
export function withAgent(state: State, automation: string, agent: AgentName | undefined): State {
  return withPick(withPick(withPick(withPick(state, 'models', automation, undefined), 'efforts', automation, undefined), 'accounts', automation, undefined), 'runsOn', automation, agent)
}

/** The state with the model of one automation picked, or the pick taken back when there is none. The effort picked for the automation goes with it: a level is one model's. */
export function withModel(state: State, automation: string, model: ModelPick | undefined): State {
  return withPick(withPick(state, 'efforts', automation, undefined), 'models', automation, model)
}

/** Read, change, write: one edit of the state. */
export async function updateState(repo: string, settings: Settings | undefined, change: (state: State) => State, git?: GitRunner): Promise<State> {
  const before = await readState(repo, settings)
  const next = change(before)
  await writeState(repo, settings, next, git, before)
  return next
}
