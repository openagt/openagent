import { Refused, UsageError } from '@openagt/command'
import { AGENTS, AGENT_LABELS, AGENT_SKILLS_DIR, DEFAULT_PUBLISH, MAX_AGENTS, isAgent, isAgents, type AgentName } from './names.js'
import { parseInterval, parseTimeOfDay, takesTimeOfDay } from './pace.js'
import { ableAgents, homeAgent, type ScheduledCommand } from './schedule.js'
import { PUBLISH_PICKS, agentInForce, modelInForce, withAgent, withModel, withPacePicked, withPick, type PublishPick, type State } from './state.js'

/** The command a setting is for: its name, and the command as its skill schedules it, refused where none does. */
export interface Target {
  name: string
  scheduled: () => Promise<ScheduledCommand>
  /** The names of a coding agent's accounts on this computer, as its runs take them. */
  accounts: (agent: AgentName) => Promise<string[]>
}

/**
 * A setting a person makes for one scheduled command on this machine: what is typed is checked, and
 * the change of the state that saves it is answered. The change refuses too, where what it takes
 * hangs on a setting made before it: a level is one model's, an account one agent's. `skill` takes a
 * setting back, and needs no scheduled command: one left for a skill that is gone can always be taken back.
 */
type Setting = (target: Target, to: string, at?: string) => Promise<(state: State) => State>

/**
 * Every setting by its name, in the order they are saved together: a new agent takes the model, the
 * effort and the account back, and a new model the effort.
 */
export const SETTINGS = {
  async pace({ name, scheduled }, to, at) {
    const interval = parseInterval(to)
    if (to !== 'skill' && to !== 'work' && !interval) throw new UsageError(`${to} is none of skill, work, or an interval like 15m, 6h, 2d, 2w, 1mo`)
    const time = at === undefined ? undefined : parseTimeOfDay(at)
    if (at !== undefined && !time) throw new UsageError(`${at} is no time of day like 10:00`)
    if (time && !(interval && takesTimeOfDay(interval.unit))) throw new UsageError('a time of day goes with days, weeks or months')
    if (to === 'skill') return s => withPick(s, 'paces', name, undefined)
    const command = await scheduled()
    if (to === 'work' && command.when === undefined) throw new Refused({ ok: false, reason: 'no-check', command: name }, `${name} has no check, so nothing would say when there is work`)
    const pace = interval ? { every: interval.text, ...(time ? { at: time.text } : {}) } : { work: true as const }
    return s => withPacePicked(s, name, pace, new Date())
  },

  async agents({ name, scheduled }, to) {
    const count = /^\d+$/.test(to) ? Number(to) : undefined
    if (to !== 'skill' && !isAgents(count)) throw new UsageError(`${to} is neither skill nor a whole number from 1 to ${MAX_AGENTS}`)
    if (to !== 'skill') await scheduled()
    return s => withPick(s, 'agents', name, count)
  },

  async agent({ name, scheduled }, to) {
    if (to === 'skill') return s => withAgent(s, name, undefined)
    if (!isAgent(to)) throw new UsageError(`${to} is none of skill, ${AGENTS.join(', ')}`)
    const command = await scheduled()
    if (!ableAgents(command).includes(to)) throw new Refused({ ok: false, reason: 'no-skill-there', command: name, agent: to }, `${AGENT_LABELS[to]} reads a project's skills from ${AGENT_SKILLS_DIR[to]}, and the skill of ${name} is only under ${command.dirs.join(' and ')}`)
    // The agent the command is made for is no pick to keep: the command then follows its skill again. The model picked for the command goes either way: a model is one agent's.
    return s => withAgent(s, name, to === homeAgent(command) ? undefined : to)
  },

  async model({ name, scheduled }, to) {
    if (to === 'skill') return s => withModel(s, name, undefined)
    if (!to.trim()) throw new UsageError('a model is the id its coding agent knows it by')
    const command = await scheduled()
    // A model is one agent's: the pick is kept with the agent the command runs on here, and holds only while it does.
    return s => withModel(s, name, { agent: agentInForce(s, command), model: to })
  },

  async effort({ name, scheduled }, to) {
    if (to === 'skill') return s => withPick(s, 'efforts', name, undefined)
    if (!/^[\w.-]+$/.test(to)) throw new UsageError('an effort is one word, the level as the coding agent names it (low, high, …)')
    const command = await scheduled()
    return s => {
      // A level is one model's: the pick is kept with the model the command's runs start on here, and holds only while they do.
      const agent = agentInForce(s, command)
      const model = modelInForce(s, command, agent)
      if (model === undefined) throw new Refused({ ok: false, reason: 'no-model', command: name }, `${name} names no model here, so a level would be one of whatever model is picked for new sessions: pick its model first`)
      return withPick(s, 'efforts', name, { agent, model, effort: to })
    }
  },

  async account({ name, scheduled, accounts }, to) {
    if (to === 'skill') return s => withPick(s, 'accounts', name, undefined)
    const command = await scheduled()
    const named = Object.fromEntries(await Promise.all(AGENTS.map(async agent => [agent, await accounts(agent)] as const)))
    return s => {
      // An account is one agent's: the pick is kept with the agent the command runs on here, and holds only while it does.
      const agent = agentInForce(s, command)
      const names = named[agent]!
      if (!names.includes(to)) throw new Refused({ ok: false, reason: 'no-account', command: name, agent, account: to }, `${AGENT_LABELS[agent]} has no account named ${to} on this computer: ${names.join(', ')}`)
      return withPick(s, 'accounts', name, { agent, account: to })
    }
  },

  async publish({ name, scheduled }, to) {
    if (!(PUBLISH_PICKS as readonly string[]).includes(to)) throw new UsageError(`${to} is none of ${PUBLISH_PICKS.join(', ')}`)
    const { finishes } = await scheduled()
    if (finishes !== undefined) throw new Refused({ ok: false, reason: 'no-choice', command: name, finishes }, `${name} has no choice of how its runs end: ${finishes}`)
    // The default is no pick to keep.
    return s => withPick(s, 'publishes', name, to === DEFAULT_PUBLISH ? undefined : (to as PublishPick))
  },
} satisfies Record<string, Setting>

/** One setting's name. */
export type SettingName = keyof typeof SETTINGS

/** Every setting's name, in the order they are saved together. */
export const SETTING_NAMES = Object.keys(SETTINGS) as SettingName[]
