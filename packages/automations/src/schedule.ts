import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { HARNESS_SKILL_DIRS } from '@openagt/git-branches'
import { automationOf, isPlainFile, standsAlone } from './automation-file.js'
import { agentsByComputer } from './room.js'
import { AGENTS, AGENT_SKILLS_DIRS, BY_COMPUTER, DEFAULT_AGENT, DEFAULT_CAP, MAX_AGENTS, OWN_AUTOMATIONS_DIR, OWN_TEXT_MAX, SESSION_SKILLS_DIR, SKILL_FILE, isAgent, isAgents, type AgentName } from './names.js'
import { parseInterval, type Interval } from './pace.js'
import type { PackagePlugins } from '@openagt/plugins'
import { pluginSkills } from './plugin-skills.js'

/**
 * The schedule (#2022): the automations of a project, each brought by the skill it runs.
 * The tool knows no automation by name; a skill says it can be scheduled with a `schedule` in the
 * front matter of its `SKILL.md`: a skill of the project's, or one a plugin on in it gives its
 * sessions (#2394). A skill neither has gives no automation here.
 *
 *     ---
 *     name: update-tickets
 *     disable-model-invocation: true
 *     schedule:
 *       every: 15m
 *       when: tickets meta | jq …
 *       waits-for: when an issue changed since the last import
 *     ---
 *
 * A skill with several modes lists one automation per mode, each with the `word` the skill gets as its
 * argument (`triage quick`, `triage consensual`):
 *
 *     schedule:
 *       - word: quick
 *         every: 6h
 *       - word: consensual
 *         every: 7d
 *
 * Each automation may say what its own mode does, in one line, as its `description`: it stands over the
 * skill's own, which an automation that says none shows.
 *
 * An automation is named as a person types it, without the slash: the skill's folder name, then the
 * automation's word when it has one. The whole name is the automation's identity (its prompt, its switch,
 * its interval, its cap, its session records).
 *
 * `when` is a shell command, run at the repository root. The automation is due while the check
 * exits 0 and prints something other than an empty JSON value. The check may read `$LAST_RUN`,
 * the time its automation last started, or was switched on when that is
 * later: a check that asks what is new since then goes quiet once a session was started for it.
 * Inside a single-quoted `jq` program the shell does not fill it in: `env.LAST_RUN` reads it there. `every` is how often at most: the
 * automation is due only once that long has passed since its last recorded start. An automation carries one
 * or both; with both, the automation starts only when both hold. `waits-for` is one plain line
 * saying what the check waits for, for a person: a check is a shell line nothing can turn into a
 * sentence. `agents` is how many sessions of the automation may be in flight at once, across every
 * computer that shares the repository, from 1 to 99, or `by-computer`, as many as the size of the computer it is read on allows
 * ({@link agentsByComputer}). `check-every: <N>s`, from 10 to 59 seconds,
 * lets the check run that often between the minute's ticks, for an automation whose answer is waited for:
 * its check must be cheap to run so often. `signal: <shell line>`, beside it, is a command the scheduler keeps
 * running while the automation is switched on: each time it prints, the check runs at once. It must end when its standard
 * input does, and the check may count on no signal: it runs every `check-every` all the same. `finishes` says, in one line, how its sessions end, for a
 * automation whose sessions publish nothing a person could pick (`Only updates tickets. It never opens a pull
 * request.`): its sessions are told no publish level, and the automation offers no choice. Every other automation's
 * sessions open a pull request, unless the person picks that they merge every PR once its checks pass.
 *
 * An automation with `each: true` has its check print a list, one item per session, each with its words. An
 * item that names a session, `{ "session": "<id>", "text": "…" }`, continues that ended session with the
 * automation and its words, on the agent provider, model and publish level its own record names; only
 * a session this computer started, as only this computer holds its conversation. An item that names what
 * a new session is for, `{ "for": "<what>", "text": "…" }`, starts one, on the automation's agent and model as
 * any automation's session, its record naming what it is for: one session for it, so the
 * check names it next time by its session. `"branch": "<name>"` beside it has the session work on that
 * branch, one that exists, instead of a fresh one. `"direct": true` beside either says that a person told the
 * agent so themselves, such as in a comment: no plugin's limit on automations holds it back. Such a check is told `$SWITCHED_ON` too, when
 * the automation was switched on on this computer: what came before, it leaves. What the words and
 * what a session is for are about is the check's and the skill's: the scheduler knows nothing of it.
 *
 * An automation with `takes: first` has its check print a JSON list of tasks, each a text, of which a session
 * works the first: the session is named after it as it starts. One with `takes: all` has it print a
 * JSON list of what its session works on, all of it (the tickets `/plan-tickets` queues a plan for):
 * the session is named after its automation and those as it starts. A session of any other automation with no `each`
 * is named from its report, once it ends.
 *
 * A plugin's automation with `with-plugin: true` has no switch of its own: it is on wherever the plugin is
 * (`plugin-automations.ts`), as `reply`, without which GitHub replies would answer nothing.
 *
 * Whether an automation runs is not the skill's to say: each person switches it on on their own
 * computer, and whether its sessions merge by themselves is theirs too. The pace and the number of
 * agents are where the skill starts: each person may set their own there, in the tool's state.
 *
 * A `schedule` the reader cannot read is skipped and named, so a typo stands down one skill's
 * automations and says so rather than silently doing nothing.
 *
 * The schedule is read from every folder an agent provider reads skills from, so a project's skills
 * are all listed; an automation whose skill is not in the folder of the agent that runs
 * automations is listed and never started, and the tick says so. A plugin's skill is linked into each
 * session's copy, so any agent provider can run its automations.
 */

/** What a session takes of the list its check prints (`takes`): the first, or all of it. */
export type Takes = 'first' | 'all'

/** One automation as its skill schedules it. */
export interface Automation {
  /** The automation's name, as typed without its slash: the skill's folder name, then at most one word the skill gets as its argument (`triage quick`). */
  name: string
  /** The check, a shell command line; absent when the automation paces by time alone. */
  when?: string
  /** How often at most, where no person set another pace: the least time since the automation's last recorded start. */
  every?: Interval
  /** What the check waits for, in one plain line for a person. */
  waitsFor?: string
  /** How often the check may run between the minute's ticks, when the automation says: its check is cheap and its answer waited for. */
  checkEvery?: { ms: number; text: string }
  /** The command kept running whose every print has the check run at once, a shell command line. */
  signal?: string
  /** Runs in flight at once, where no person set another number. */
  cap: number
  /** How its sessions end, in one line, for an automation whose sessions publish nothing a person picks: they are told no publish level. */
  finishes?: string
  /** The skills folder the skill was read from (`.claude/skills`); for a plugin's skill, the one a session on Claude Code finds it linked in. */
  dir: string
  /** Every skills folder that holds the skill: an agent provider can run the automation only when its own folder is among them. */
  dirs: string[]
  /** The agent provider the skill is made for, when it names one: a session is on it where no person picked another. */
  agent?: AgentName
  /** The model the skill is made for, when it names one: a model of the agent the skill names, of Claude Code when it names none. A session on that agent starts on it where no person picked another; a session on another agent does not. */
  model?: string
  /** What the automation does, in the skill's own words: its automation's `description`, else the `description` of the skill's front matter, when either says one. */
  description?: string
  /** The plugin that gives the skill, for an automation of a plugin's skill: its files are the plugin's, linked into each session's copy, and no copy needs to hold them. */
  plugin?: string
  /** Whether the automation's check prints one item per session: a session it continues, on that session's own agent provider, model and publish level, or what a new session is for. */
  each?: true
  /** What a session takes of the JSON list of texts the automation's check prints: the first, a task it works, or all, what its skill works on. The session is named after it as it starts. */
  takes?: Takes
  /** It comes and goes with its plugin, and has no switch of its own: that plugin, as a person reads it (`GitHub replies`). */
  withPlugin?: string
  /**
   * The text of an automation that is no skill: an automation a person keeps on this computer alone.
   * Its text is in no copy, so a session of it is handed the text with its prompt, which is the
   * automation's name. A skill's automation has none: its session is sent its command
   * (`/update-tickets`), and the agent provider reads the skill's text from the copy.
   */
  text?: string
  /**
   * Whether it is a person's own automation whose file reads as the tool writes one, and
   * is no link: the tool can show it, save it again and remove it. Neither a skill a person or a
   * package wrote, nor an automation changed by hand into something the tool does not write. The
   * one place that says so: the command line asks the schedule.
   */
  editable?: true
}

/** A skill whose `schedule` could not be read, with why; or, marked `own`, an automation kept on this computer that is not listed. */
export interface Unlisted {
  skill: string
  reason: string
  own?: true
}

/** Why the schedule lists nothing under a name, in one line for a person. */
export function whyUnlisted(unlisted: Unlisted): string {
  return `${unlisted.own ? `the automation ${unlisted.skill}, kept on this computer, is not listed` : `the schedule of ${unlisted.skill} cannot be read`}: ${unlisted.reason}`
}

/** The schedule as read. */
export interface Schedule {
  automations: Automation[]
  /** The skills whose `schedule` could not be read, and the automations kept on this computer that are not listed. */
  unreadable: Unlisted[]
  /** The names a skill of the project and an automation kept on this computer both have: neither is listed, and this computer's picks under such a name are taken back. */
  clashes?: string[]
  /**
   * The folders of the commands every plugin on in the project gives its sessions' agents, each once:
   * a check runs them by name, as a session's agent does. Every skill's, not only those with an automation: a
   * automation's check runs another skill's command (`update-tickets` runs `tickets`, a skill with no
   * automation), as its session's agent has every skill's.
   */
  commandDirs?: string[]
}

const SKILL = /^[a-z0-9][a-z0-9-]*$/
const WORD = SKILL
const AUTOMATION_KEYS = ['word', 'description', 'every', 'when', 'waits-for', 'check-every', 'signal', 'agents', 'agent', 'model', 'each', 'takes', 'finishes', 'with-plugin']

/** `check-every`: a whole number of seconds from 10 to 59, and `s`. */
const CHECK_EVERY = /^([1-5][0-9])s$/

/**
 * The automations a skill schedules, out of its `SKILL.md` in the skills folder `dir`: none when the
 * file has no front matter or the front matter no `schedule`. One automation or a list of them; any one
 * that cannot be read makes the whole `schedule` unreadable, and the reason names the automation. Pure.
 */
export function skillSchedule(skill: string, md: string, dir: string): Schedule {
  const unreadable = (reason: string): Schedule => ({ automations: [], unreadable: [{ skill, reason }] })
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)
  if (!front) return { automations: [], unreadable: [] }
  let data: unknown
  try {
    data = parseYaml(front[1]!)
  } catch {
    // Only a skill that tries to schedule something is named: an agent provider reads front matter
    // more loosely than YAML does, and a skill with no `schedule` is none of this tool's business.
    return /^schedule\s*:/m.test(front[1]!) ? unreadable('the front matter is not YAML') : { automations: [], unreadable: [] }
  }
  const written = isMap(data) ? data['schedule'] : undefined
  if (written === undefined) return { automations: [], unreadable: [] }
  // A `schedule:` with nothing after it is YAML's null: no automation, like an empty list.
  const all = Array.isArray(written) ? written : written === null ? [] : [written]
  if (all.length === 0) return unreadable('the schedule is empty')
  const said = isMap(data) ? data['description'] : undefined
  const description = typeof said === 'string' && said.trim() ? { description: said.trim() } : {}
  const automations: Automation[] = []
  for (const one of all) {
    const automation = parseAutomation(skill, one, dir)
    if (typeof automation === 'string') return unreadable(all.length > 1 ? `automation ${automations.length + 1}: ${automation}` : automation)
    if (automations.some(c => c.name === automation.name)) return unreadable(`two automations are named ${automation.name}`)
    automations.push({ ...description, ...automation })
  }
  return { automations, unreadable: [] }
}

/**
 * One automation: `every: <N><m|h|d|w|mo>`, `when: <shell line>`, `waits-for: <one line>`, `check-every: <N>s`, `signal: <shell line>`, `agents: <N|by-computer>`,
 * `word: <the skill's argument>`, `description: <one line>`, `each: true`, `takes: <first|all>`, `finishes: <one line>`, `with-plugin: true`. At least one of `every` and `when`, else nothing says when.
 * `every: 0m` is refused rather than read as "always", which is the key being absent. A key the
 * reader does not know is refused too: it is a typo, or a rule this tool would not follow.
 * `waits-for` says what the check waits for, so an automation without `when` has none. An automation with `each`
 * needs `when`, which names the sessions, and so does one with `takes`, whose `when` lists the tasks; an automation has one of the two at most.
 * Answers the automation, or why the automation cannot be read.
 */
function parseAutomation(skill: string, written: unknown, dir: string): Automation | string {
  if (!isMap(written)) return 'an automation is a list of keys'
  const unknown = Object.keys(written).find(key => !AUTOMATION_KEYS.includes(key))
  if (unknown !== undefined) return `unknown key ${unknown}`
  const { word, description, every, when, signal, agents, agent, model, each, takes, finishes } = written
  const waitsFor = written['waits-for']
  const checkEvery = written['check-every']
  const withPlugin = written['with-plugin']
  if (word !== undefined && !(typeof word === 'string' && WORD.test(word))) return 'word is one word of lower-case letters, digits and dashes'
  if (description !== undefined && !(typeof description === 'string' && description.trim() && !description.trim().includes('\n'))) return 'description is one line of text'
  const asEvery = every === undefined ? undefined : parseInterval(String(every))
  if (every !== undefined && !asEvery) return 'every is a number from 1 to 9999 and a unit, m, h, d, w or mo (15m, 6h, 7d, 2w, 1mo)'
  if (when !== undefined && !(typeof when === 'string' && when.trim())) return 'when is a shell command line'
  if (waitsFor !== undefined && !(typeof waitsFor === 'string' && waitsFor.trim() && !waitsFor.trim().includes('\n'))) return 'waits-for is one line of text'
  if (agents !== undefined && agents !== BY_COMPUTER && !isAgents(agents)) return `agents is a whole number from 1 to ${MAX_AGENTS}, or ${BY_COMPUTER}`
  if (agent !== undefined && !isAgent(agent)) return `agent is one of ${AGENTS.join(', ')}`
  if (model !== undefined && !(typeof model === 'string' && /^\S+$/.test(model))) return 'model is one word, the id its agent provider knows the model by'
  if (when === undefined && every === undefined) return 'it needs every or when, or both'
  if (waitsFor !== undefined && when === undefined) return 'waits-for needs when'
  if (checkEvery !== undefined && !CHECK_EVERY.test(String(checkEvery))) return 'check-every is a number of seconds from 10 to 59 and s (15s)'
  if (checkEvery !== undefined && when === undefined) return 'check-every needs when'
  if (signal !== undefined && !(typeof signal === 'string' && signal.trim())) return 'signal is a shell command line'
  if (signal !== undefined && checkEvery === undefined) return 'signal needs check-every'
  if (each !== undefined && each !== true) return 'each is true, or left out'
  if (finishes !== undefined && !(typeof finishes === 'string' && finishes.trim() && !finishes.trim().includes('\n'))) return 'finishes is one line of text'
  if (withPlugin !== undefined && withPlugin !== true) return 'with-plugin is true, or left out'
  if (each === true && when === undefined) return 'an automation with each needs when, the check that names the sessions'
  if (takes !== undefined && takes !== 'first' && takes !== 'all') return 'takes is first or all, or left out'
  if (takes !== undefined && when === undefined) return 'an automation with takes needs when, the check that lists the tasks'
  if (takes !== undefined && each === true) return 'an automation has each or takes, not both'
  return {
    name: word === undefined ? skill : `${skill} ${word}`,
    ...(typeof description === 'string' ? { description: description.trim() } : {}),
    ...(typeof when === 'string' ? { when: when.trim() } : {}),
    ...(asEvery ? { every: asEvery } : {}),
    ...(typeof waitsFor === 'string' ? { waitsFor: waitsFor.trim() } : {}),
    ...(checkEvery !== undefined ? { checkEvery: { ms: Number(CHECK_EVERY.exec(String(checkEvery))![1]) * 1000, text: String(checkEvery) } } : {}),
    ...(typeof signal === 'string' ? { signal: signal.trim() } : {}),
    cap: agents === BY_COMPUTER ? agentsByComputer() : isAgents(agents) ? agents : DEFAULT_CAP,
    dir,
    dirs: [dir],
    ...(isAgent(agent) ? { agent } : {}),
    ...(typeof model === 'string' ? { model } : {}),
    ...(each === true ? { each: true as const } : {}),
    ...(takes === 'first' || takes === 'all' ? { takes } : {}),
    ...(typeof finishes === 'string' ? { finishes: finishes.trim() } : {}),
    // Named by its skill until the schedule says the plugin that gives it.
    ...(withPlugin === true ? { withPlugin: skill } : {}),
  }
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The project's schedule: every skill's automations, the skills in name order, then the automations
 * a person keeps on this computer alone, in name order. Skills are read from each folder an agent
 * provider reads skills from, the folder of the agent that runs automations first; a skill in
 * two folders is read once, from the first folder that holds its `SKILL.md`. Then the skills the
 * plugins on in the project give its sessions (`plugins`): one named as a skill of the project's own
 * is the project's. A project with no skill and no automation of the person's schedules nothing.
 *
 * An automation kept on this computer is one file, written like a skill's: its front matter holds
 * one automation of the schedule, and its text is what a session is handed. One that cannot be listed is named
 * with why. One whose name a skill of the project has too is not listed, and neither are that
 * skill's automations: a session is counted by its automation's name and this computer's picks are kept
 * under it, so the two cannot be told apart.
 */
export async function readSchedule(repo: string, plugins: PackagePlugins, readSkills: typeof pluginSkills = pluginSkills): Promise<Schedule> {
  const files = new Map<string, { md: string; dir: string; dirs: string[]; plugin?: string; label?: string }>()
  for (const dir of [SESSION_SKILLS_DIR, ...HARNESS_SKILL_DIRS.filter(d => d !== SESSION_SKILLS_DIR)]) {
    const entries = await readdir(join(repo, dir)).catch(() => [])
    for (const skill of entries) {
      if (!SKILL.test(skill)) continue
      const known = files.get(skill)
      // A skill in two folders is read once, from the first; the other folder is only noted, by whether the skill's file is there.
      const md = known ? ((await isFile(join(repo, dir, skill, SKILL_FILE))) ? known.md : undefined) : await readFile(join(repo, dir, skill, SKILL_FILE), 'utf8').catch(() => undefined)
      if (md === undefined) continue
      if (known) known.dirs.push(dir)
      else files.set(skill, { md, dir, dirs: [dir] })
    }
  }
  const given = await readSkills(repo, plugins)
  for (const skill of given.skills) {
    if (files.has(skill.name) || !SKILL.test(skill.name)) continue
    const md = await readFile(join(skill.dir, SKILL_FILE), 'utf8').catch(() => undefined)
    if (md !== undefined) files.set(skill.name, { md, dir: SESSION_SKILLS_DIR, dirs: [...new Set(AGENTS.flatMap(agent => AGENT_SKILLS_DIRS[agent]))], plugin: skill.plugin, label: skill.label })
  }
  const commandDirs = [...new Set(given.skills.flatMap(skill => skill.commands ?? []))]
  const schedule: Schedule = { automations: [], unreadable: [], ...(commandDirs.length > 0 ? { commandDirs } : {}) }
  for (const skill of [...files.keys()].sort()) {
    const { md, dir, dirs, plugin, label } = files.get(skill)!
    const read = skillSchedule(skill, md, dir)
    // A shared automation is a skill the tool wrote: its file reads as the tool writes one, alone in its folder where the tool saves them, a folder that is no link.
    const editable = plugin === undefined && automationOf(skill, md) !== undefined && (await standsAlone(repo, skill))
    // A skill of the project's own has no plugin to come and go with.
    schedule.automations.push(...read.automations.map(({ withPlugin, ...automation }) => ({ ...automation, dirs, ...(withPlugin !== undefined && label !== undefined ? { withPlugin: label } : {}), ...(plugin !== undefined ? { plugin } : {}), ...(editable ? { editable: true as const } : {}) })))
    schedule.unreadable.push(...read.unreadable)
  }
  schedule.unreadable.push(...given.unreadable)
  const kept = (await readdir(join(repo, OWN_AUTOMATIONS_DIR)).catch((): string[] => [])).filter(file => file.endsWith('.md')).sort()
  for (const file of kept) {
    const name = file.slice(0, -3)
    const unlisted = (reason: string): void => void schedule.unreadable.push({ skill: name, reason, own: true })
    if (!SKILL.test(name)) {
      unlisted('its file name may only have lower-case letters, digits and dashes')
      continue
    }
    const md = await readFile(join(repo, OWN_AUTOMATIONS_DIR, file), 'utf8').catch(() => undefined)
    if (md === undefined) {
      unlisted('its file cannot be read')
      continue
    }
    if (files.has(name)) {
      // One name, two things: a session is counted by its automation's name, and this computer's picks are
      // kept under it. Neither is listed, and the picks are taken back, so that the skill's automation
      // does not start on the switch the automation was given, now or once the file is gone.
      const before = schedule.automations.length
      schedule.automations = schedule.automations.filter(c => c.name.split(' ')[0] !== name)
      schedule.clashes = [...(schedule.clashes ?? []), name]
      const taken = files.get(name)!.plugin
      unlisted(`${taken !== undefined ? `the ${taken} plugin's skill` : 'a skill of the project'} has this name too${schedule.automations.length < before ? ', so neither is listed' : ''}: rename or delete ${OWN_AUTOMATIONS_DIR}/${file}, then switch on what you want`)
      continue
    }
    const read = skillSchedule(name, md, OWN_AUTOMATIONS_DIR)
    const text = skillText(md)
    if (read.unreadable.length > 0) unlisted(read.unreadable[0]!.reason)
    else if (read.automations.length === 0) unlisted('it has no schedule')
    else if (read.automations.length !== 1 || read.automations[0]!.name !== name) unlisted('its schedule must be one automation, with no word')
    else if (text === '') unlisted('it has no text after its front matter')
    else if (text.length > OWN_TEXT_MAX) unlisted(`its text is ${text.length} characters, and ${OWN_TEXT_MAX} is the most`)
    else schedule.automations.push({ ...read.automations[0]!, text, ...(automationOf(name, md) !== undefined && (await isPlainFile(join(repo, OWN_AUTOMATIONS_DIR, file))) ? { editable: true as const } : {}) })
  }
  return schedule
}

/** Whether a path is a file, a link to one included: a skill linked into an agent's folder is a skill there. */
function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    found => found.isFile(),
    () => false,
  )
}

/**
 * The text of a skill file after its front matter, without its outer blank lines and without NUL
 * characters: what an agent is told. The front matter ends where the schedule's reader ends it,
 * at the first line that opens with three dashes, whatever follows them on that line.
 */
export function skillText(md: string): string {
  const front = /^---\r?\n[\s\S]*?\r?\n---[^\n]*(\n|$)/.exec(md)
  return (front ? md.slice(front[0].length) : md).replaceAll('\0', '').trim()
}

/** The file an automation's skill is, from the repository root: the skills folder it was read from, or the one given, the automation's first word, the skill's file (`.claude/skills/triage/SKILL.md` for `triage quick`). */
export function skillFile(automation: Pick<Automation, 'name' | 'dir'>, dir: string = automation.dir): string {
  return `${dir}/${automation.name.split(' ')[0]}/${SKILL_FILE}`
}

/** The folder an agent provider reads an automation's skill from; nothing when it reads none the skill is in. */
export function skillsDirFor(automation: Pick<Automation, 'dirs'>, agent: AgentName): string | undefined {
  return AGENT_SKILLS_DIRS[agent].find(dir => automation.dirs.includes(dir))
}

/**
 * The agent providers that can run an automation: those that read a folder its skill is in. An
 * automation kept on this computer is no skill: a session is handed its text, so any agent can.
 */
export function ableAgents(automation: Pick<Automation, 'dirs' | 'text'>): AgentName[] {
  return AGENTS.filter(agent => automation.text !== undefined || skillsDirFor(automation, agent) !== undefined)
}

/**
 * The agent provider an automation is made for: the one its skill names, else Claude Code when it can
 * run the automation, else the one that can. Where a session is on when no person picked another, and
 * the agent the skill's own model goes with.
 */
export function homeAgent(automation: Pick<Automation, 'agent' | 'dirs' | 'text'>): AgentName {
  if (automation.agent !== undefined) return automation.agent
  const able = ableAgents(automation)
  return able.includes(DEFAULT_AGENT) ? DEFAULT_AGENT : (able[0] ?? DEFAULT_AGENT)
}

/**
 * The prompt an automation runs with: its slash command, which the agent's harness expands, the word
 * after it handed to the skill. An automation kept on this computer is no command in a session's
 * copy: its prompt is its name alone, with no slash, and its text is handed over with it
 * (`ownAttached`, in `check.ts`). Either way the prompt names the automation, which is what its sessions are
 * counted by, whatever its text says and however the text changes.
 */
export function promptOf(automation: Pick<Automation, 'name' | 'text'>): string {
  return automation.text === undefined ? `/${automation.name}` : automation.name
}

/**
 * The automation a session's prompt is counted under, so a session a person started counts against that
 * automation's cap and interval like a scheduled one; nothing for a prompt that names none.
 *
 * A prompt that opens with a slash names a skill's automation: the automation whose name it
 * is (`/triage quick` → `triage quick`), else the one its first word is (`/work-queue now` →
 * `work-queue`). A prompt with no slash names no skill's automation: it is a session of an automation
 * kept on this computer when it is that automation's name and nothing else (`answer-comments`).
 * The two never cross: a skill's automation typed by hand is no session of an automation of that name,
 * and an automation's session is none of a skill's.
 */
export function automationOfPrompt(prompt: string, schedule: Schedule): string | undefined {
  const typed = prompt.trim()
  if (!typed.startsWith('/')) return schedule.automations.some(c => c.text !== undefined && c.name === typed) ? typed : undefined
  const skills = schedule.automations.filter(c => c.text === undefined)
  const named = typed.slice(1)
  if (skills.some(c => c.name === named)) return named
  const first = named.split(/\s+/)[0]!
  return skills.some(c => c.name === first) ? first : undefined
}
