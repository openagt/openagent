import { rpcClient, type ModuleCommandResult, type ModuleHost, type UiProject } from '@openagt/ui/module'
import { effortLabel } from '@openagt/sessions/parts'
import { AGENTS, AGENT_LABELS, DEFAULT_AGENT, DEFAULT_PUBLISH, MAX_COUNT, dueFrom, isAgent, isAgents, isTime, paceInForce, parseInterval, parseTimeOfDay, skillsDirsOf, switchedOnByOf, takesTimeOfDay, type AgentName, type PacePick, type PaceUnit, type PublishPick, type SwitchedOnBy, type TickDecision } from '../src/browser.js'
import type { DriverEffort } from '@openagt/agent-driver/browser'

// What the module shows of each project's scheduler: the server part's `status`, as the command's
// `status` says it: the state as it stands, whether the scheduler's process is alive, and the
// schedule as the project's files say it at that moment. Forgiving: a field that is not what
// `status` promises reads as absent, and a project whose scheduler cannot be read is a row that
// says why.

/** How a row's sessions may end, as a person picks it, in the order offered, with its label: the default first. */
export const PUBLISH_LABELS: Readonly<Record<PublishPick, string>> = {
  pr: 'Open a pull request',
  merge: 'Merge every pull request',
}

/** What each choice means, under its label. */
export const PUBLISH_DETAILS: Readonly<Record<PublishPick, string>> = {
  pr: 'The default. It merges on its own only if one of the agent’s skills allows it.',
  merge: 'Every pull request merges on its own once its checks pass, unreviewed.',
}

export const PUBLISH_PICKS = Object.keys(PUBLISH_LABELS) as PublishPick[]

/** One automation the project's skills schedule, as its file says it now, with this computer's switch and publish pick. */
export interface AutomationStatus {
  automation: string
  /** How often at most, as written (`1d`). */
  every?: string
  /** The check, when the skill gives one. */
  when?: string
  /** What the check waits for, in one plain line, when the skill gives one. */
  waitsFor?: string
  /** How often the check runs between the minute's ticks, as written (`15s`), when the skill says. */
  checkEvery?: string
  /** Whether it runs on this computer: off until a person switched it on here. */
  on: boolean
  /** While it is on: when it was switched on, ISO, and who did, where that was kept. */
  switchedOn?: { at: string; by?: SwitchedOnBy }
  /** How a session of the automation ends on this computer: the pick made here, else a pull request. None of the row's while it {@link finishes} its own way. */
  publish: PublishPick
  /** How its sessions end, in its skill's one line, for a row that offers no choice (`Only updates tickets. It never opens a pull request.`). */
  finishes?: string
  /** This computer's pace for the automation, where a person set one: it stands in for the skill's interval. */
  pace?: PacePick
  /** How many sessions of the automation its skill lets be in flight at once, when it is more than one. */
  skillAgents?: number
  /** This computer's number of sessions of the automation in flight at once, where a person set one: it stands in for the skill's. */
  agents?: number
  /** What the automation's skill does, in the skill's own words, when it says. */
  description?: string
  /** Whether the row also resumes sessions its check names: those go on with their own agent provider, model and publish level, and the picks are for the sessions it starts. */
  each?: true
  /** Whether it is an automation the person keeps on this computer alone, not a skill of the project. */
  onThisComputer?: true
  /** Whether it is a person's own automation as the tool wrote it: the page can open it to be saved again, and remove it. */
  editable?: true
  /** The plugin whose skill schedules the automation, for one of a plugin's skills, not the project's. */
  plugin?: string
  /** That plugin as a person reads it, for an automation that comes and goes with it: its own switch cannot be pressed. */
  withPlugin?: string
  /** A shared automation whose file git never had: removing it takes it from nobody else. */
  untracked?: true
  /** A shared automation whose file is not where a session's copy starts, as this computer last saw it: that start point. A session of it would start nothing. */
  notOn?: string
  /** The automation's last session, when it has one: which session, when it started, and whether it failed. */
  lastSession?: LastSession
  /** When a tick last started the automation, also once that session was deleted. */
  startedAt?: string
  /** What the scheduler's last tick decided for the automation, when it decided anything. */
  decision?: TickDecision
  /** The agent provider the automation is made for: where its sessions are on until a person picks another here. */
  home: AgentName
  /** The model its skill names, when it names one. */
  skillModel?: string
  /** The agent provider that model is a model of: the sessions start on it only while they are on that agent. */
  skillModelAgent?: AgentName
  /** The agent providers that can run the automation: those whose own skills folder holds its skill. */
  able: readonly AgentName[]
  /** The agent provider this computer's sessions of the automation are on, where a person picked another than the one it is made for. */
  runsOn?: AgentName
  /** The model this computer's sessions of the automation start on, where a person picked one for the agent its sessions are on. A pick made for another agent is none. */
  model?: string
  /** How hard this computer's sessions of the automation think, where a person picked a level for the model they start on. A pick made for another model is none. */
  effort?: string
  /** The account of its agent's this computer's sessions of the automation start on, where a person picked one for the agent its sessions are on. A pick made for another agent is none. */
  account?: string
}

/** The agent provider a row's sessions are on, on this computer: the one picked here, else the one the row is made for. */
export function agentOf(automation: Pick<AutomationStatus, 'home' | 'runsOn'>): AgentName {
  return automation.runsOn ?? automation.home
}

/**
 * The model a row names for its sessions on this computer, given the agent they are on: the one picked
 * here for that agent; else the one its skill names for that agent. None: they start on the
 * person's Default profile's for that agent, as their sessions do. The same rule the scheduler follows.
 * `agent` may be one being tried in the panel: the pick, made for the agent the sessions are on now,
 * does not go with another.
 */
export function modelOf(automation: Pick<AutomationStatus, 'home' | 'runsOn' | 'model' | 'skillModel' | 'skillModelAgent'>, agent: AgentName = agentOf(automation)): string | undefined {
  return (agent === agentOf(automation) ? automation.model : undefined) ?? (agent === automation.skillModelAgent ? automation.skillModel : undefined)
}

/** An agent provider as the page is given it: its name for a session, its label, and the models it lists. */
export interface AgentModels {
  value: string
  label: string
  /** Its models, each with the levels of effort it takes: none for one that takes none. */
  models: readonly { value: string; label: string; efforts?: readonly DriverEffort[]; /** Its provider may use what is sent to it to improve the model. */ mayTrain?: true }[]
  /** Why it lists no model, in words: it is still being asked, or could not say. */
  modelsNote?: string
  /** Its program is not on this computer. */
  missing?: true
}

/** A model's name as its agent lists it, the id itself for one it does not list. */
export function modelLabel(agents: readonly AgentModels[], agent: AgentName, id: string): string {
  return agents.find(a => a.value === agent)?.models.find(m => m.value === id)?.label ?? id
}

/** What a row that also resumes sessions says beside its picks: a session it continues keeps its own. */
export const EACH_KEEPS_OWN = 'Sessions it resumes keep the settings they started with'

/** The levels of effort a model of an agent takes, as the agent lists them: none for a model it does not list, or that takes none. */
export function modelEfforts(agents: readonly AgentModels[], agent: AgentName, model: string | undefined): readonly DriverEffort[] {
  return model === undefined ? [] : (agents.find(a => a.value === agent)?.models.find(m => m.value === model)?.efforts ?? [])
}

/**
 * What a row's sessions are on, for its line: the agent, the model when the row names one with the
 * level picked for it, and the account picked for them ("Claude Code, Opus 5.5 High, account
 * Work"; "Codex").
 */
export function runsOnWords(automation: AutomationStatus, agents: readonly AgentModels[]): string {
  const agent = agentOf(automation)
  const model = modelOf(automation, agent)
  const effort = model !== undefined && automation.effort !== undefined ? ` ${effortLabel(automation.effort)}` : ''
  return `${AGENT_LABELS[agent]}${model === undefined ? '' : `, ${modelLabel(agents, agent, model)}${effort}`}${automation.account !== undefined ? `, account ${automation.account}` : ''}`
}

/** An automation's last session as the scheduler lists it: the session's id, when it started (ISO), whether it failed, and whether it is still going. */
export interface LastSession {
  id: string
  at: string
  failed?: true
  running?: true
}

/** A row's last session out of what `status` printed; nothing when it is not what the command promises. */
function lastSessionOf(value: unknown): LastSession | undefined {
  const session = record(value)
  if (typeof session['id'] !== 'string' || session['id'] === '' || !isTime(session['at'])) return undefined
  return { id: session['id'], at: session['at'], ...(session['failed'] === true ? { failed: true as const } : {}), ...(session['running'] === true ? { running: true as const } : {}) }
}

/**
 * Whether a row is one a person made with "New automation", and no skill of the project: its file
 * reads as the tool writes one, or it is kept on this computer alone. The page lists the two kinds
 * apart.
 */
export function isOwn(automation: Pick<AutomationStatus, 'editable' | 'onThisComputer'>): boolean {
  return automation.editable === true || automation.onThisComputer === true
}

/** A row's name as the page writes it: its command with the slash, as a person types it; an automation kept on this computer is no command to type, so its name alone. */
export function rowTitle(automation: Pick<AutomationStatus, 'automation' | 'onThisComputer'>): string {
  return automation.onThisComputer ? automation.automation : `/${automation.automation}`
}

/** A skill of the project whose `schedule` the scheduler could not read, with why: its automations are missing from the list. Marked `own`, an automation kept on this computer that is not listed. */
export interface UnreadableSchedule {
  skill: string
  reason: string
  own?: true
}

/** What the page says of something the scheduler could not list, in a sentence. */
export function unlistedWords(unreadable: UnreadableSchedule): string {
  return `${unreadable.own ? `The automation ${unreadable.skill} is not listed` : `Could not read the schedule of ${unreadable.skill}`}: ${unreadable.reason}`
}

/** One project's scheduler, as its `status` answered. */
export interface SchedulerRow {
  project: UiProject
  /** Why the status could not be read; the rest is then empty. */
  error?: string
  /** Whether ticks start agents. */
  on: boolean
  /** Whether the scheduler's process outlives the dashboard that started it. */
  keepAlive: boolean
  /** Whether the scheduler's own process is alive on this computer. */
  running: boolean
  lastTick?: { at: string; decisions: TickDecision[] }
  /** The automations; empty where no skill of the project schedules one. */
  automations: AutomationStatus[]
  /** The skills whose `schedule` cannot be read, and the automations kept on this computer that are not listed. */
  unreadable: UnreadableSchedule[]
  /** Each agent provider's accounts on this computer, by name, in the order its sessions try them: what a row's account is picked from. */
  codingAccounts: Partial<Record<AgentName, string[]>>
}

function isPick(value: unknown): value is PublishPick {
  return (PUBLISH_PICKS as unknown[]).includes(value)
}

/** Whether a value of the state reads as a pace a person set: "whenever there is work", or an interval the tool reads. */
function isPace(value: unknown): boolean {
  // The same two readings as the tool's own (`paceInForce`): anything else is no pace, and the row says its skill's.
  const pick = record(value)
  return pick['work'] === true || (typeof pick['every'] === 'string' && parseInterval(pick['every']) !== undefined)
}

/** A command's answer, or a value in it, read as its fields: anything but an object has none. */
export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** Who switched an automation on, as the state says it: nothing where it says nothing. */
function byOf(value: unknown): { by?: SwitchedOnBy } {
  const by = switchedOnByOf(value)
  return by !== undefined ? { by } : {}
}

/**
 * Who switched a row on, in words for its line: a teammate by name, their agent, an agent, or, on a
 * computer of one person, "you". Nothing where it was not kept, or where its plugin did.
 */
export function switchedOnWords(by: SwitchedOnBy | undefined): string | undefined {
  if (by === undefined || by.plugin !== undefined) return undefined
  const person = by.name ?? by.login
  if (by.agent !== undefined) return person !== undefined ? `Switched on by ${person}’s agent` : 'Switched on by an agent'
  if (person !== undefined) return `Switched on by ${person}`
  return 'Switched on by you'
}

/** What a tick says of a skill whose `schedule` it could not read, before the reason. */
const UNREADABLE = 'unreadable schedule: '

/** What a tick says of an automation kept on this computer that it does not list, before the reason. */
const UNLISTED = 'unlisted automation: '

/** A project's row from what `status` answered: each automation as the project's files say it now, with this computer's switch and picks and the last tick's decision folded in, and the skills whose schedule cannot be read. */
export function schedulerRow(project: UiProject, output: unknown): SchedulerRow {
  const state = record(output)
  const tick = record(state['lastTick'])
  const switches = record(state['switches'])
  const switchedBy = record(state['switchedBy'])
  const publishes = record(state['publishes'])
  const paces = record(state['paces'])
  const agents = record(state['agents'])
  const runsOn = record(state['runsOn'])
  const models = record(state['models'])
  const efforts = record(state['efforts'])
  const accounts = record(state['accounts'])
  const starts = record(state['starts'])
  const decisions: TickDecision[] = []
  for (const item of Array.isArray(tick['decisions']) ? (tick['decisions'] as unknown[]) : []) {
    const d = record(item)
    if (typeof d['automation'] !== 'string' || typeof d['outcome'] !== 'string') continue
    decisions.push({ automation: d['automation'], outcome: d['outcome'], ...(typeof d['session'] === 'string' ? { session: d['session'] } : {}) })
  }
  const automations: AutomationStatus[] = []
  for (const item of Array.isArray(state['schedule']) ? (state['schedule'] as unknown[]) : []) {
    const row = record(item)
    const automation = row['automation']
    if (typeof automation !== 'string') continue
    const picked = publishes[automation]
    const home = isAgent(row['agent']) ? row['agent'] : DEFAULT_AGENT
    const on = isAgent(runsOn[automation]) ? runsOn[automation] : home
    const modelPick = record(models[automation])
    const effortPick = record(efforts[automation])
    const accountPick = record(accounts[automation])
    // A line that says something is not listed is no decision of an automation, though it may carry an automation's name.
    const decision = decisions.find(d => d.automation === automation && !d.outcome.startsWith(UNREADABLE) && !d.outcome.startsWith(UNLISTED))
    const skillModel = typeof row['model'] === 'string' && row['model'] !== '' ? { skillModel: row['model'], skillModelAgent: isAgent(row['modelAgent']) ? row['modelAgent'] : DEFAULT_AGENT } : {}
    const model = modelPick['agent'] === on && typeof modelPick['model'] === 'string' && modelPick['model'].trim() !== '' ? { model: modelPick['model'] } : {}
    // A level picked for another model than the one the sessions start on is none, and so is an account picked for another agent.
    const inForce = modelOf({ home, ...(on !== home ? { runsOn: on } : {}), ...model, ...skillModel })
    automations.push({
      automation,
      ...(typeof row['every'] === 'string' ? { every: row['every'] } : {}),
      ...(typeof row['when'] === 'string' ? { when: row['when'] } : {}),
      ...(typeof row['waitsFor'] === 'string' ? { waitsFor: row['waitsFor'] } : {}),
      ...(typeof row['checkEvery'] === 'string' ? { checkEvery: row['checkEvery'] } : {}),
      on: isTime(switches[automation]),
      ...(isTime(switches[automation]) ? { switchedOn: { at: switches[automation], ...byOf(switchedBy[automation]) } } : {}),
      // Until a person picks, a pull request: the same rule the scheduler follows.
      publish: isPick(picked) ? picked : DEFAULT_PUBLISH,
      ...(typeof row['finishes'] === 'string' && row['finishes'].trim() !== '' ? { finishes: row['finishes'].trim() } : {}),
      ...(isPace(paces[automation]) ? { pace: paces[automation] as PacePick } : {}),
      ...(isAgents(row['agents']) && row['agents'] > 1 ? { skillAgents: row['agents'] } : {}),
      ...(isAgents(agents[automation]) ? { agents: agents[automation] } : {}),
      home,
      ...skillModel,
      able: Array.isArray(row['able']) ? AGENTS.filter(agent => (row['able'] as unknown[]).includes(agent)) : AGENTS,
      // The agent the row is made for is no pick, whatever the state still holds; and a model picked for another agent than the one its sessions are on is none.
      ...(on !== home ? { runsOn: on } : {}),
      ...model,
      ...(inForce !== undefined && effortPick['agent'] === on && effortPick['model'] === inForce && typeof effortPick['effort'] === 'string' && effortPick['effort'].trim() !== '' ? { effort: effortPick['effort'] } : {}),
      ...(accountPick['agent'] === on && typeof accountPick['account'] === 'string' && accountPick['account'].trim() !== '' ? { account: accountPick['account'] } : {}),
      ...(typeof row['description'] === 'string' ? { description: row['description'] } : {}),
      ...(row['each'] === true ? { each: true as const } : {}),
      ...(row['onThisComputer'] === true ? { onThisComputer: true as const } : {}),
      ...(row['editable'] === true ? { editable: true as const } : {}),
      ...(typeof row['plugin'] === 'string' ? { plugin: row['plugin'] } : {}),
      ...(typeof row['withPlugin'] === 'string' ? { withPlugin: row['withPlugin'] } : {}),
      ...(row['untracked'] === true ? { untracked: true as const } : {}),
      ...(typeof row['notOn'] === 'string' ? { notOn: row['notOn'] } : {}),
      ...(lastSessionOf(row['lastSession']) ? { lastSession: lastSessionOf(row['lastSession'])! } : {}),
      ...(isTime(starts[automation]) ? { startedAt: starts[automation] } : {}),
      ...(decision ? { decision } : {}),
    })
  }
  return {
    project,
    on: state['on'] === true,
    keepAlive: state['keepAlive'] === true,
    running: state['running'] === true,
    ...(typeof tick['at'] === 'string' ? { lastTick: { at: tick['at'], decisions } } : {}),
    automations,
    unreadable: (Array.isArray(state['unreadable']) ? (state['unreadable'] as unknown[]) : []).flatMap((item): UnreadableSchedule[] => {
      const said = record(item)
      return typeof said['skill'] === 'string' && typeof said['reason'] === 'string' ? [{ skill: said['skill'], reason: said['reason'], ...(said['own'] === true ? { own: true as const } : {}) }] : []
    }),
    codingAccounts: Object.fromEntries(AGENTS.flatMap(agent => {
      const names = record(state['codingAccounts'])[agent]
      return Array.isArray(names) ? [[agent, names.filter((name): name is string => typeof name === 'string' && name !== '')]] : []
    })),
  }
}

/** The key every part of the page reads {@link readSchedulers} of these projects under (their ids, joined): one read for all of them. */
export function schedulersKey(projectIds: string): string {
  return `automations:rows:${projectIds}`
}

/** The module's server part, called from the page: typed by its file. */
export const server = (host: Pick<ModuleHost, 'call'>) => rpcClient<typeof import('../src/server.js')>(host)

/** The `scheduler` command run in a project (the server part's `scheduler`): its answer, or why there is none, also when it could not be asked. */
export const runScheduler = (host: Pick<ModuleHost, 'call'>, projectId: string, args: string[]): Promise<ModuleCommandResult> => server(host).scheduler(projectId, { args }).then(output => ({ ok: true, output }), notAsked)

/** Every project's scheduler, one row per project in the order given: the server part's `status` read in each. */
export function readSchedulers(host: ModuleHost, projects: readonly UiProject[]): Promise<SchedulerRow[]> {
  return Promise.all(
    projects.map(project =>
      server(host)
        .status(project.id, {})
        .then(
          (status): SchedulerRow => schedulerRow(project, status),
          (err: unknown): SchedulerRow => ({ project, error: notAsked(err).error, on: false, keepAlive: false, running: false, automations: [], unreadable: [], codingAccounts: {} }),
        ),
    ),
  )
}

/** A command, or a save, that could not even be asked, as its answer: a failure that says why, so the page says it and the next one still runs. */
export function notAsked(err: unknown): { ok: false; error: string } {
  return { ok: false, error: err instanceof Error ? err.message : String(err) }
}

/** A unit's word on the page, in the order the menu lists them. */
export const UNIT_WORDS: Readonly<Record<PaceUnit, string>> = { m: 'minute', h: 'hour', d: 'day', w: 'week', mo: 'month' }

/** An interval as written, spelled out: `15m` is "15 minutes", `1h` is "1 hour", `2w` is "2 weeks". One the tool would not have read is shown as written. */
export function spelled(every: string): string {
  const read = parseInterval(every)
  return read ? `${read.count} ${UNIT_WORDS[read.unit]}${read.count === 1 ? '' : 's'}` : every
}

/** An interval as "Every" says it: one of a unit is the unit alone ("day"), any other as {@link spelled} spells it ("2 days"). */
function everyWords(every: string): string {
  const read = parseInterval(every)
  return read?.count === 1 ? UNIT_WORDS[read.unit] : spelled(every)
}

/** A text as a sentence starts: with a capital. */
export const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** A sentence with its full stop, added only when it has none. */
export const stopped = (text: string): string => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)

/** What a row with a shell line waits for, when its words do not say: the line itself. */
export const PRINTS_SOMETHING = 'when its shell command prints something'

/**
 * When an automation runs, as a sentence, by the pace in force: this computer's, else its
 * skill's. By time alone, an interval is "Every 6 hours", and with a time of day "Every 2 days at
 * 10:00". With a check, what it waits for comes first, then the interval: "When a ticket needs a
 * plan, at most every 10 minutes", and with a time of day "…, at most every 2 days, not before
 * 10:00", since the automation starts once the check finds work, which may be later that day. A check
 * whose skill gives no plain line is {@link PRINTS_SOMETHING}.
 */
export function pace(automation: AutomationStatus): string {
  const waits = automation.waitsFor ?? PRINTS_SOMETHING
  const skills = automation.every === undefined ? undefined : parseInterval(automation.every)
  const inForce = paceInForce(automation.pace, { ...(skills ? { every: skills } : {}), ...(automation.when !== undefined ? { when: automation.when } : {}) })
  // An interval of the skill's the tool would not have read is shown as written.
  const every = inForce ? everyWords(inForce.every.text) : automation.pace === undefined && automation.every !== undefined ? automation.every : undefined
  if (every === undefined) return sentence(waits)
  if (automation.when === undefined) return inForce?.at ? `Every ${every} at ${inForce.at.text}` : `Every ${every}`
  return `${sentence(waits)}, at most every ${every}${inForce?.at ? `, not before ${inForce.at.text}` : ''}`
}

/** Whether the pace an automation runs at is one a person set on this computer, not its skill's. */
export function ownPace(automation: AutomationStatus): boolean {
  return draftOf(automation).kind !== 'skill'
}

/**
 * A pace as the Edit box holds it while a person picks: the skill's own, whenever there is work,
 * or an interval typed as a count and a unit with an optional time of day. The count and the time
 * are text, as typed, so a half-typed one is no pace yet. A time field left half typed reports no
 * text at all, so the draft holds that it is half typed beside it.
 */
export type PaceDraft = { kind: 'skill' } | { kind: 'work' } | { kind: 'every'; count: string; unit: PaceUnit; at: string; atHalfTyped?: true }

/** The draft an automation's Edit box opens with: its pace on this computer, the skill's own where nobody set one or the one set cannot be followed. */
export function draftOf(automation: AutomationStatus): PaceDraft {
  const pick = automation.pace
  if (pick === undefined) return { kind: 'skill' }
  // "Whenever there is work" is what a skill with a check and no interval says already.
  if ('work' in pick && pick.work === true) return automation.when !== undefined && automation.every !== undefined ? { kind: 'work' } : { kind: 'skill' }
  const every = 'every' in pick ? parseInterval(pick.every) : undefined
  if (!every || !('every' in pick)) return { kind: 'skill' }
  const at = takesTimeOfDay(every.unit) && pick.at !== undefined ? parseTimeOfDay(pick.at) : undefined
  return { kind: 'every', count: String(every.count), unit: every.unit, at: at?.text ?? '' }
}

/**
 * What a draft is on the command line, after `pace <automation>`: `skill`, `work`, or an interval
 * with its time of day when it has one. Nothing while the draft is no pace yet: a count that is
 * no whole number above 0, a time that is none. A time typed beside minutes or hours is left out,
 * since the page hides the field then.
 */
export function paceArgs(draft: PaceDraft): string[] | undefined {
  if (draft.kind !== 'every') return [draft.kind]
  const every = /^\d+$/.test(draft.count.trim()) ? parseInterval(`${draft.count.trim()}${draft.unit}`) : undefined
  if (!every) return undefined
  if (!takesTimeOfDay(every.unit)) return [every.text]
  if (draft.atHalfTyped) return undefined
  if (draft.at.trim() === '') return [every.text]
  const at = parseTimeOfDay(draft.at.trim())
  return at ? [every.text, at.text] : undefined
}

/** What keeps a draft from being a pace yet, for the person typing it; nothing when it is one. */
export function paceProblem(draft: PaceDraft): string | undefined {
  if (paceArgs(draft)) return undefined
  if (draft.kind === 'every' && !(/^\d+$/.test(draft.count.trim()) && parseInterval(`${draft.count.trim()}${draft.unit}`))) return `Type a whole number, from 1 to ${MAX_COUNT}.`
  return 'Finish the time of day, like 10:00, or clear it.'
}

/** An automation as it would read with a draft saved: what the Edit box's sentence describes. The automation as it is while the draft is no pace yet. */
export function withDraft(automation: AutomationStatus, draft: PaceDraft): AutomationStatus {
  const args = paceArgs(draft)
  if (!args) return automation
  const { pace: _pace, ...rest } = automation
  if (args[0] === 'skill') return rest
  return { ...rest, pace: args[0] === 'work' ? { work: true } : { every: args[0]!, ...(args[1] !== undefined ? { at: args[1] } : {}), since: '' } }
}

/** How many sessions of an automation may be in flight at once, as this computer counts: the number set here, else the skill's, one when it says none. */
export function atOnce(automation: AutomationStatus): number {
  return automation.agents ?? automation.skillAgents ?? 1
}

/** Whether an automation's number of agents at once is worth saying: when it is more than one, or a person set it, even to one. */
export function saysAtOnce(automation: AutomationStatus): boolean {
  return atOnce(automation) > 1 || automation.agents !== undefined
}

/** A number of agents at once, as a sentence: "One at a time", "Up to 3 at once". */
export function atOnceWords(count: number): string {
  return count === 1 ? 'One at a time' : `Up to ${count} at once`
}

/** What a row with `each`'s number at once counts, said beside where it is set: each thing its check names gets one agent at a time, and different ones go on side by side. */
export const EACH_AT_ONCE = 'Never two on the same item, such as an issue or a pull request'


/** A number of agents at once as the Edit box holds it while a person picks: the skill's own, or a count as typed. */
export type AgentsDraft = { kind: 'skill' } | { kind: 'own'; count: string }

/** The draft an automation's Edit box opens with: its number on this computer, the skill's own where nobody set one. */
export function agentsDraftOf(automation: AutomationStatus): AgentsDraft {
  return automation.agents === undefined ? { kind: 'skill' } : { kind: 'own', count: String(automation.agents) }
}

/** What a draft is on the command line, after `agents <automation>`: `skill`, or the count. Nothing while the count is no whole number from 1 to 99. */
export function agentsArgs(draft: AgentsDraft): string[] | undefined {
  if (draft.kind === 'skill') return ['skill']
  const typed = draft.count.trim()
  return /^\d+$/.test(typed) && isAgents(Number(typed)) ? [String(Number(typed))] : undefined
}

/**
 * How an automation's sessions end on this computer, in the few words of its row's tag: the choice
 * picked, or, for a row with none, the first sentence of what its skill says ("Only updates tickets").
 */
export function publishes(automation: Pick<AutomationStatus, 'publish' | 'finishes'>): string {
  return automation.finishes !== undefined ? automation.finishes.replace(/\.(\s.*)?$/s, '') : PUBLISH_LABELS[automation.publish]
}

/**
 * What the scheduler last decided for an automation, for a person. An automation the agent
 * provider cannot run says so whatever its switch: switching it on would start nothing. Then nothing
 * for an automation switched off here, whose row says "Off", for one switched on that no tick has
 * decided yet, and for one the tick started, whose row says when it last ran. A decision is said in
 * plain words where the tool's own are a rule's shorthand ("Nothing waiting now", "One is already running",
 * "Waits: …" for a limit), and in the tool's words with a capital where they carry a reason only the
 * tool knows (`Check failed: …`). An automation whose wait is not over says when it starts next:
 * "Next start in 3h, if there is work", "Next start Saturday 10:00".
 */
export function decided(automation: AutomationStatus, now: Date = new Date()): string | undefined {
  const elsewhere = cannotRun(automation)
  if (elsewhere) return elsewhere
  // Whether the row's agent can read its skill is said off the files, as of now: the last look's word on it may be about another agent, picked away since.
  if (!automation.on || automation.decision?.outcome.startsWith('not an automation of ')) return undefined
  return waitingWords(automation, now) ?? outcomeWords(automation.decision?.outcome)
}

/**
 * What an automation whose last look found its wait not over says: when it starts next, in the words
 * its Edit panel uses. A look that named the time it is due from (a pace with a time of day) is
 * taken at its word; else the time left is counted from the row's last start, as of now. Nothing
 * for any other decision.
 */
function waitingWords(automation: AutomationStatus, now: Date): string | undefined {
  const outcome = automation.decision?.outcome
  if (outcome === undefined || !/^not due \((last start|next start from) /.test(outcome)) return undefined
  const named = /^not due \(next start from (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d),/.exec(outcome)
  const from = named && new Date(Number(named[1]), Number(named[2]) - 1, Number(named[3]), Number(named[4]), Number(named[5]))
  if (from && from.getTime() > now.getTime()) return `Next start ${nextWords(from, now)}${automation.when !== undefined ? ', if there is work' : ''}`
  return nextStart(automation, now)
}

/** That a session of a row would start nothing, for a person: the agent provider its sessions are on reads no folder its skill is in, or, a shared automation, not yet where a session's copy starts. Nothing for a row that can run. */
export function cannotRun(automation: Pick<AutomationStatus, 'home' | 'runsOn' | 'able' | 'notOn'>): string | undefined {
  const agent = agentOf(automation)
  if (!automation.able.includes(agent)) return notThere(AGENT_LABELS[agent], skillsDirsOf(agent))
  if (automation.notOn !== undefined) return notYet(automation.notOn, true)
  return undefined
}

/** That a skill is not yet where a session's copy starts: not committed, with no remote; else not on that branch, as this clone or this computer last saw it. */
const notYet = (ref: string, lastSeen: boolean): string => (ref === 'HEAD' ? 'Cannot start yet: its skill is not committed' : `Cannot start yet: its skill is not on ${ref}${lastSeen ? ' (as of the last fetch)' : ''}`)

const notThere = (agent: string, dir: string): string => `Cannot start on ${agent}: its skill is not in ${dir}`

/**
 * What the scheduler's last look found holds a row back, whatever its pace: its skill is not where
 * a session's copy starts, or its agent provider is not ready, which hold back "Run now" too; or the
 * usage limit of its accounts or a plugin's limit on automations, which hold back only the starts the scheduler makes by
 * itself. Nothing for any other look, nor for one session of a row with each: its own agent and limits are asked for it,
 * and hold it alone.
 */
export function heldBy(automation: Pick<AutomationStatus, 'decision'>): 'every start' | 'limit' | undefined {
  const held = /^(not on \S+|not ready: |(?:usage|automation) limit: )/.exec(automation.decision?.outcome ?? '')
  if (!held) return undefined
  return held[1]!.endsWith(' limit: ') ? 'limit' : 'every start'
}

/** Whether the scheduler's last look could not ask a row's check whether there is work: it starts nothing until that is put right. */
export function checkFailed(automation: Pick<AutomationStatus, 'decision'>): boolean {
  return automation.decision?.outcome.startsWith('check failed: ') ?? false
}

/** One decision of the scheduler, a tick's or the answer to "Run now", for a person; nothing for one the row already says in another place: that it is switched off, that it started. A wait that is not over is said by {@link decided}, which knows the row. */
export function outcomeWords(outcome: string | undefined): string | undefined {
  if (outcome === undefined || outcome === 'switched off on this computer' || outcome.startsWith('started ') || outcome.startsWith('resumed ')) return undefined
  // A row with each says why of each session it did not resume or start: the reason is said as any other.
  const notGone = /^(?:session \S+ not resumed|no session for \S+): (.*)$/.exec(outcome)
  if (notGone) return outcomeWords(notGone[1]!)
  const elsewhere = /^not an automation of (.+?): its skill is only under .+?, not (.+)$/.exec(outcome)
  if (elsewhere) return notThere(elsewhere[1]!, elsewhere[2]!)
  // The latest look's, not the last session's: that session may well have had work.
  if (outcome === 'not due') return 'Nothing waiting now'
  const unpublished = /^not on (\S+?)( as this clone last saw it)?: /.exec(outcome)
  if (unpublished) return notYet(unpublished[1]!, unpublished[2] !== undefined)
  const capped = /^cap reached \((\d+) in flight/.exec(outcome)
  if (capped) return capped[1] === '1' ? 'One is already running' : `${capped[1]} are already running`
  const limit = /^(?:usage|automation) limit: (.*)$/.exec(outcome)
  if (limit) return `Waits: ${limit[1]}`
  return sentence(outcome)
}

/** A stretch of time still to wait, for a person: "12 min", "3h", "2 days". */
function waitWords(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.round(hours / 24)} days`
}

/**
 * When an automation that is switched on starts next, for a person, by the same two things the
 * Edit panel says a row runs by: what it waits for, and how long it waits after a start. While
 * the wait is not over: "Next start in 3h", or the time it is due from when its pace has a time of
 * day ("Next start tomorrow 10:00"), with ", if there is work" for a row with a shell line. Once
 * the wait is over, or with no wait: "Starts when there is work" for a row with a shell line,
 * which the scheduler asks every minute; a row that runs by time alone starts at the scheduler's
 * next look, within a minute. Counted from the row's last start as the scheduler lists it, like the scheduler's own.
 */
export function nextStart(automation: AutomationStatus, now: Date = new Date()): string {
  const work = automation.when !== undefined
  const soon = work ? 'Starts when there is work' : 'Starts within a minute'
  const skills = automation.every === undefined ? undefined : parseInterval(automation.every)
  const inForce = paceInForce(automation.pace, { ...(skills ? { every: skills } : {}), ...(automation.when !== undefined ? { when: automation.when } : {}) })
  if (!inForce) return soon
  const last = [automation.lastSession?.at, automation.startedAt].filter(isTime).sort().at(-1)
  const from = dueFrom(inForce, last === undefined ? undefined : new Date(last), now, work)
  if (from.getTime() <= now.getTime()) return soon
  const when = inForce.at ? nextWords(from, now) : `in ${waitWords(from.getTime() - now.getTime())}`
  return `Next start ${when}${work ? ', if there is work' : ''}`
}

/**
 * What an automation that is switched on says of its next start, in one line. Why it cannot start,
 * where the scheduler's last look gave a reason only the tool knows (a limit, a check that
 * failed, enough of it running already, a skill that is not where a session starts); else when it
 * starts next, by its pace ({@link nextStart}).
 */
export function startsNext(automation: AutomationStatus, now: Date = new Date()): string {
  const elsewhere = cannotRun(automation)
  if (elsewhere) return elsewhere
  const outcome = automation.decision?.outcome
  // What the last look said of the pace or of the work is said better by the pace itself, as of now.
  const paced = outcome === undefined || outcome === 'not due' || outcome.startsWith('not due (') || outcome.startsWith('started ') || outcome === 'switched off on this computer'
  return (paced ? undefined : decided(automation, now)) ?? nextStart(automation, now)
}

/** Why nothing starts by itself in a project though rows are switched on, in a sentence; nothing while its scheduler is on and running. */
export function schedulerStopped(row: Pick<SchedulerRow, 'on' | 'running'>): string | undefined {
  if (!row.on) return 'The scheduler is off'
  if (!row.running) return 'The scheduler is on, but not running'
  return undefined
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A coming local time, for a person: "today 10:00", "tomorrow 10:00", the weekday within a week ("Saturday 10:00"), else the date ("24 Oct 10:00"). A time already past, read off an old tick, is "within a minute", at the scheduler's next look. */
export function nextWords(when: Date, now: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0')
  if (when.getTime() <= now.getTime()) return 'within a minute'
  const time = `${two(when.getHours())}:${two(when.getMinutes())}`
  const days = Math.round((new Date(when.getFullYear(), when.getMonth(), when.getDate()).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000)
  if (days === 0) return `today ${time}`
  if (days === 1) return `tomorrow ${time}`
  if (days > 1 && days < 7) return `${WEEKDAYS[when.getDay()]} ${time}`
  return `${when.getDate()} ${MONTHS[when.getMonth()]} ${time}`
}

/** The one word a scheduler's row leads with, and its colour. */
export function schedulerStatus(row: Pick<SchedulerRow, 'error' | 'on' | 'running'>): { label: string; tone: string } {
  if (row.error !== undefined) return { label: 'not readable', tone: 'text-danger' }
  if (!row.on) return { label: 'off', tone: 'text-muted-foreground' }
  if (!row.running) return { label: 'on, not running', tone: 'text-warning' }
  return { label: 'on', tone: 'text-success' }
}

/** What a row says after a press: the session it started, why none did, or that it failed. */
export interface Answered {
  failed?: string
  note?: string
  started?: string
  /** Whether the session started is one that went on, not a new one. */
  resumed?: true
}

/**
 * What "Run now" answered (`scheduler now`), for the row to say: the session it started, or why
 * none started, in the page's words for the scheduler's decision. Nothing to do, or one already
 * running, is no failure.
 */
export function startedNow(answer: ModuleCommandResult): Answered {
  if (answer.ok) {
    const output = record(answer.output)
    return { started: typeof output['session'] === 'string' ? output['session'] : '', ...(output['resumed'] === true ? { resumed: true as const } : {}) }
  }
  if (answer.error === 'not due') return { note: 'Nothing started. There is no work.' }
  if (answer.error.startsWith('cap reached ')) return { note: `Nothing started. ${outcomeWords(answer.error)}.` }
  // The dashboard ended the command before it answered: whether it had started the session by then is not known here.
  if (answer.error.endsWith(' took too long')) return { failed: 'No answer in time. A session may have started all the same: check when it last ran.' }
  const why = outcomeWords(answer.error) ?? answer.error
  return { failed: `Nothing started. ${/[.!?]$/.test(why) ? why : `${why}.`}` }
}
