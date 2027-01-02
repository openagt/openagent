import { Refused, UsageError, inRepo, parseCommandArgs, runCommandLine, helpRows, helpText, type Command } from '@openagt/command'
import { projectRoot } from '@openagt/sessions/folder'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import type { PackagePlugins, Settings } from '@openagt/plugins'
import { agentProvider, driverFor } from '@openagt/sessions'
import { checkAsSessions, runNow, runScheduler, schedulerStatus, startScheduler, stopScheduler, tickProject } from './scheduler.js'
import { readState, updateState, withoutAutomation, withoutListed, withSwitchedOff, withSwitchedOn, switcherOf, type State } from './state.js'
import { SETTINGS, SETTING_NAMES, type SettingName, type Target } from './settings.js'
import { AGENTS, AGENT_LABELS, DEFAULT_AGENT, MAX_AGENTS, WRITE_LINE_TIMEOUT_MS, isAgent, skillsDirsOf } from './names.js'
import { readSchedule, whyUnlisted, type Automation } from './schedule.js'
import { addAutomation, editAutomation, removeAutomation, shownAutomation, whyRefused } from './automation.js'
import { tryCheck } from './check.js'
import type { NewAutomation } from './automation-file.js'
import { lineContext, writeLine } from './write-line.js'
import { handedHere, type Handed } from './handed.js'

/**
 * The command line: JSON on stdout, one line for a person on stderr, and the exit code says how
 * it went — 0 for a result, 1 for a refusal or a failure, 2 for a command that could not be read.
 * The same contract as the skills' commands, so a person and a dashboard read it the same way.
 */

const USAGE = `usage: scheduler <command>

${helpRows([
  ['tick', `sweep, read the automations the project's skills schedule, start what is due, each a session of agent-runner`],
  ['start [--keep-alive]', 'the scheduler on, ticking every minute in its own process; OpenAgent starts it in each project where some automation is switched on, for as long as it runs itself'],
  ['stop [--unless-keep-alive]', 'the scheduler off; runs in flight go to the end; with the flag a keep-alive scheduler is left running, as OpenAgent leaves it when it stops'],
  ['status', `the state file with this computer's switches and paces, whether the scheduler's process is alive, and the schedule as the project's files say it now`],
  ['model <automation> <id|skill>', `the model this computer's sessions of an automation start on, by the id its agent provider knows it by, the automation quoted when it has a word after it; kept with the agent the automation runs on here, and holding only while it runs on that agent; skill for the model its skill names again, else the one the person's Default agent profile picks for that agent, with its effort, as their sessions start on, taken for any name`],
  ['effort <automation> <level|skill>', `how hard this computer's sessions of an automation think, a level of the model they start on, as its agent provider names it (low, high, …); kept with that model, and holding only while the sessions start on it, so refused while the automation names no model here (neither picked nor its skill's); skill for the person's Default agent profile's again, with its model, else the model's own level, taken for any name. Picking another model takes it back`],
  ['account <automation> <name|skill>', `the account of its agent provider's that this computer's sessions of an automation start on, by the name the person gave it (the one of their own login is This computer until they rename it); kept with that agent, so refused for a name the agent has no account by here; a start waits while that account is at its limit, and a usage limit moves a session on to the next account with room. skill for whichever account has room again, taken for any name`],
  [`agent <automation> <${AGENTS.join('|')}|skill>`, `the agent provider this computer's sessions of an automation are on; refused for an agent that does not read a folder the automation's skill is in (${AGENTS.map(agent => `${skillsDirsOf(agent)} for ${AGENT_LABELS[agent]}`).join(', ')}); skill for the agent its skill is made for again, taken for any name; the automation quoted when it has a word after it. The model, effort and account picked for the automation go with either: each is one agent's.`],
  ['set <automation> [--pace <p>] [--agents <n>] [--agent <a>] [--model <id>] [--effort <level>] [--account <name>] [--publish <p>]', `several of an automation's settings at once, each as the command of its name takes it, a pace with its time of day as one value ("2d 10:00"): all are saved, or none when one is refused`],
  ['switch <automation> <on|off>', "whether an automation runs on this computer, the automation as status names it (quoted when it has a word after it); every one starts off, and off is taken for any name, but one that is part of a plugin is on wherever that plugin is, and is switched off with it. Kept with its pace in OpenAgent's settings, so both are saved only where OpenAgent started this automation: from its dashboard, or an agent it started"],
  ['publish <automation> <pr|merge>', `how this computer's sessions of an automation end: pr, the default, opens their pull request, which merges on its own only where a skill of the session allows it; merge sets every one to merge on its own once its checks pass, unreviewed. Refused for an automation whose skill says how its sessions finish (finishes:). Of an automation that also resumes sessions, as its agent and model, only for the sessions it starts: one it resumes goes on with its own`],
  ['pace <automation> <skill|work|N<m|h|d|w|mo>> [HH:MM]', `how often at most an automation starts on this computer: an interval (15m, 6h, 2d, 2w, 1mo; 1 to 9999), with a time of day for days, weeks or months (2d 10:00, this computer's time); work for whenever its check finds work; skill for the skill's own pace again, taken for any name`],
  ['agents <automation> <skill|N>', `how many sessions of an automation may be in flight at once: another starts only while fewer than N are in flight; a whole number from 1 to ${MAX_AGENTS}; skill for the skill's own number again, taken for any name`],
  ['add <name> --prompt <text> [--every <N<m|h|d|w|mo>>] [--when <shell line>] [--waits-for <line>] [--private]', `a person's own automation, saved as a command skill of the project: the prompt is the skill's text, and its schedule a pace (--every), a check (--when, a shell line that prints what is new; it may read $LAST_RUN), or both; --waits-for says in one plain line what the check waits for. The file is yours to commit: its automation starts no session before it is on the commit a session's copy starts from. With --private it is kept on this computer alone, in this tool's own folder: nothing to commit, nobody else gets the automation, and it can start at once: a session is named by the automation's name and handed the prompt. The prompt is in each session's record. Refused for a name a skill of the project, or an automation kept on this computer, already has`],
  ['show <name>', 'an automation saved with add, as it stands: its prompt, its pace, its check, its file, whether it is kept on this computer alone, and its version, a name for what the file says now. Refused, like edit and remove, for anything whose file does not read as add writes one: a skill of the project, or an automation changed by hand since; those are edited and removed by hand'],
  ['edit <name> [--prompt <text>] [--every <N<m|h|d|w|mo>>] [--when <shell line>] [--waits-for <line>] [--was <version>]', `save an automation again under its name: what is given takes the place of what its file said, what is left out stays, and --every, --when or --waits-for given empty (--when=) removes that part; what a check waits for goes out with the check. Its past sessions, its switch and your picks for it stay. A shared one is a change of yours to commit: a session is told the new prompt only once the change is on the commit a session's copy starts from. With --was, the version show answered, it is refused when the file was changed since: a form opened a while ago writes over no change made by hand`],
  ['remove <name>', `delete an automation's file, and what this computer held for it: its switch, its pace, its number of agents, its agent provider, its model, its effort, its account, its publish pick. Nothing is committed: the deletion of a shared one is yours to commit, and everyone else keeps the automation until it reaches them. What was never committed cannot be brought back: all of one kept on this computer, and a shared one's file or its last changes. The records of its past sessions stay`],
  ['now <automation>', `start one session of an automation now, whatever its switch, its pace and how near the usage limit is: a person asked for it. An automation with a check starts only when the check finds work (it has 10 seconds); how many at once, where a session's copy starts and whether the agent provider can start hold as on a tick. It needs no scheduler running. Not ready within 20 seconds, it starts nothing`],
  ['try --when <shell line>', 'run a check once, as a tick would, asking what is new since a day ago: what it printed and whether an agent would start; nothing is saved or started; it has 20 seconds, less than a tick gives a check'],
  [`write-line --words <plain words> [--agent <${AGENTS.join('|')}>]`, `a shell line for --when, written from what it waits for said in plain words, by one session of the agent provider (Claude Code unless named) with no tools: a fraction of a cent. The line is only printed, as {line}, or {none} with why no line can do it; nothing is run or saved. It has ${WRITE_LINE_TIMEOUT_MS / 1000} seconds`],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a failure (the reason on stderr), 2 for a usage error.')}`

/** Why a line cannot be saved here. */
export interface CliIo {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

/** The command, run with what the OpenAgent that started this process handed down to it (`handed`), asked for once a command line is read. */
export function runCli(argv: string[], io: CliIo, git: GitRunner = nodeGitRunner(), handed: () => Promise<Handed> = handedHere): Promise<number> {
  return runCommandLine(argv, io, { program: 'scheduler', usage: USAGE, commands: COMMANDS }, io, git, handed)
}

const COMMANDS: Record<string, Command<[CliIo, GitRunner, () => Promise<Handed>]>> = {
  async tick(args, io, git, handed) {
    parseCommandArgs(args, {}, 0)
    const repo = await project(io.cwd, git)
    const record = await tickProject(repo, { ...(await handed()), git, log: io.stderr })
    return { ok: true, ...record }
  },

  async start(args, io, git, handed) {
    const { values } = parseCommandArgs(args, { foreground: { type: 'boolean' }, 'keep-alive': { type: 'boolean' } }, 0)
    const repo = await project(io.cwd, git)
    const opts = values['keep-alive'] ? { keepAlive: true } : {}
    const given = await handed()
    const state = values.foreground ? await runScheduler(repo, given, { ...opts, log: io.stderr }) : await startScheduler(repo, given.settings, opts)
    return { ok: true, ...state }
  },

  async stop(args, io, git, handed) {
    const { values } = parseCommandArgs(args, { 'unless-keep-alive': { type: 'boolean' } }, 0)
    const repo = await project(io.cwd, git)
    const state = await stopScheduler(repo, (await handed()).settings, { ...(values['unless-keep-alive'] ? { unlessKeepAlive: true } : {}) })
    if (state.kept) io.stderr('keep-alive is on, the scheduler keeps running')
    return { ok: true, ...state }
  },

  async status(args, io, git, handed) {
    parseCommandArgs(args, {}, 0)
    const repo = await project(io.cwd, git)
    return { ok: true, ...(await schedulerStatus(repo, await handed(), git)) }
  },

  model: setting('model'),
  effort: setting('effort'),
  account: setting('account'),
  agent: setting('agent'),
  publish: setting('publish'),
  pace: setting('pace', 3),
  agents: setting('agents'),

  async set(args, io, git, handed) {
    const flag = { type: 'string' } as const
    const { positionals, values } = parseCommandArgs(args, { pace: flag, agents: flag, agent: flag, model: flag, effort: flag, account: flag, publish: flag } satisfies Record<SettingName, typeof flag>, 1)
    const given = SETTING_NAMES.flatMap(name => (values[name] !== undefined ? [{ name, value: values[name] }] : []))
    if (given.length === 0) throw new UsageError(`set needs what to set: ${SETTING_NAMES.map(name => `--${name}`).join(', ')}`)
    const repo = await project(io.cwd, git)
    const { plugins, settings } = await handed()
    const target = targetOf(repo, plugins, positionals[0]!)
    const changes: ((state: State) => State)[] = []
    for (const { name, value } of given) {
      // A pace is one value of one word or two, its time of day the second; any other value is taken as it is: an account's name may have a space.
      const [to, at, ...more] = name === 'pace' ? value.trim().split(/\s+/) : [value]
      if (more.length > 0) throw new UsageError(`${value} is no pace like 2d 10:00`)
      changes.push(await SETTINGS[name](target, to!, at))
    }
    return saved(repo, settings, s => changes.reduce((state, change) => change(state), s), git)
  },

  async switch(args, io, git, handed) {
    const { positionals } = parseCommandArgs(args, {}, 2)
    const [name, to] = positionals as [string, string]
    if (to !== 'on' && to !== 'off') throw new UsageError(`${to} is neither on nor off`)
    const repo = await project(io.cwd, git)
    const { plugins, settings } = await handed()
    // One that comes and goes with its plugin has no switch: off, it would leave the plugin on and doing nothing.
    const follows = to === 'off' ? (await readSchedule(repo, plugins)).automations.find(automation => automation.name === name)?.withPlugin : undefined
    if (follows !== undefined) throw new Refused({ ok: false, reason: 'with-plugin', plugin: follows }, `${name} is part of ${follows}: switch that off instead, in OpenAgent's Settings › Plugins`)
    // Off needs no automation: a switch left on for a skill that is gone can always be taken back.
    if (to === 'off') return saved(repo, settings, s => withSwitchedOff(s, name), git)
    await scheduled(repo, plugins, name)
    const now = new Date()
    // Who switched it on is kept with it, for its automation to say.
    return saved(repo, settings, s => withSwitchedOn(s, name, now, switcherOf()), git)
  },

  async add(args, io, git, handed) {
    const { positionals, values } = parseCommandArgs(args, { prompt: { type: 'string' }, every: { type: 'string' }, when: { type: 'string' }, 'waits-for': { type: 'string' }, private: { type: 'boolean' } }, 1)
    if (values.prompt === undefined) throw new UsageError('add needs --prompt, what the agent is told')
    const repo = await project(io.cwd, git)
    const outcome = await addAutomation(repo, typed(positionals[0]!, values.prompt, values), git, values.private ? { onThisComputer: true } : {})
    if (outcome.ok) {
      // A new automation starts off, at its own pace, on this computer: nothing an automation of that name left behind here decides for it.
      await forget(repo, (await handed()).settings, s => withoutAutomation(s, outcome.automation), git)
      return outcome
    }
    throw new Refused(outcome, whyRefused(outcome))
  },

  async show(args, io, git, handed) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const shown = await shownAutomation(await project(io.cwd, git), (await handed()).plugins, positionals[0]!)
    if ('reason' in shown) throw new Refused(shown, whyRefused(shown))
    return { ok: true, ...shown }
  },

  async edit(args, io, git, handed) {
    const { positionals, values } = parseCommandArgs(args, { prompt: { type: 'string' }, every: { type: 'string' }, when: { type: 'string' }, 'waits-for': { type: 'string' }, was: { type: 'string' } }, 1)
    if (values.prompt === undefined && values.every === undefined && values.when === undefined && values['waits-for'] === undefined) throw new UsageError('edit needs what to change: --prompt, --every, --when or --waits-for')
    // A flag left out leaves that part as the file says it; a schedule flag given empty removes its part.
    const part = (typed: string | undefined): string | null | undefined => (typed === undefined ? undefined : typed.trim() === '' ? null : typed)
    const outcome = await editAutomation(await project(io.cwd, git), (await handed()).plugins, positionals[0]!, { prompt: values.prompt, every: part(values.every), when: part(values.when), waitsFor: part(values['waits-for']) }, git, values.was !== undefined ? { was: values.was } : {})
    if (outcome.ok) return outcome
    throw new Refused(outcome, whyRefused(outcome))
  },

  async remove(args, io, git, handed) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const repo = await project(io.cwd, git)
    const { plugins, settings } = await handed()
    const outcome = await removeAutomation(repo, plugins, positionals[0]!, git)
    if (!outcome.ok) throw new Refused(outcome, whyRefused(outcome))
    // What this computer held for the automation goes with it, and the last tick's record stops naming it, so a dashboard stops listing it at once.
    await forget(repo, settings, s => withoutListed(withoutAutomation(s, outcome.automation), outcome.automation), git)
    return outcome
  },

  async now(args, io, git, handed) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const repo = await project(io.cwd, git)
    const given = await handed()
    const automation = await scheduled(repo, given.plugins, positionals[0]!)
    const started = await runNow(repo, automation, { ...given, git, log: io.stderr })
    if (started.ok) return { ok: true, automation: automation.name, session: started.session.id, ...(started.resumed ? { resumed: true } : {}) }
    throw new Refused({ ok: false, reason: 'not-started', automation: automation.name, outcome: started.outcome }, started.outcome)
  },

  async try(args, io, git, handed) {
    const { values } = parseCommandArgs(args, { when: { type: 'string' } }, 0)
    if (values.when === undefined || !values.when.trim()) throw new UsageError('try needs --when, the shell line to run')
    const repo = await project(io.cwd, git)
    const { plugins } = await handed()
    return { ok: true, ...(await tryCheck(repo, values.when.trim(), new Date(), checkAsSessions(plugins, await readSchedule(repo, plugins)))) }
  },

  async 'write-line'(args, io, git, handed) {
    const { values } = parseCommandArgs(args, { words: { type: 'string' }, agent: { type: 'string' } }, 0)
    const words = values.words?.trim()
    if (!words) throw new UsageError('write-line needs --words, what the line waits for in plain words')
    const agent = values.agent ?? DEFAULT_AGENT
    if (!isAgent(agent)) throw new UsageError(`--agent is one of ${AGENTS.join(', ')}`)
    const repo = await project(io.cwd, git)
    // None of the person's own setup: the session answers in words, and what it would load is only cost.
    const driver = driverFor(await agentProvider((await handed()).plugins, agent), 'write-line', { memory: false, connectors: false, skills: false })
    const written = await writeLine(driver, words, await lineContext(repo, git))
    if ('failed' in written) throw new Refused({ ok: false, reason: 'not-written', detail: written.failed }, written.failed)
    return { ok: true, ...written }
  },

}

/** The command that saves one setting of an automation: its name, then the setting's own words. */
function setting(name: SettingName, most = 2): Command<[CliIo, GitRunner, () => Promise<Handed>]> {
  return async (args, io, git, handed) => {
    const { positionals } = parseCommandArgs(args, {}, 2, most)
    const [automation, to, at] = positionals as [string, string, string | undefined]
    const repo = await project(io.cwd, git)
    const { plugins, settings } = await handed()
    return saved(repo, settings, await SETTINGS[name](targetOf(repo, plugins, automation), to, at), git)
  }
}

/** The automation of that name as what settings are made for: read once, and only where one of them needs it. */
function targetOf(repo: string, plugins: PackagePlugins, name: string): Target {
  let read: Promise<Automation> | undefined
  return { name, scheduled: () => (read ??= scheduled(repo, plugins, name)) }
}

/** Write a change of the state, and answer the state as written: what a command that sets something answers. */
async function saved(repo: string, settings: Settings | undefined, change: (state: State) => State, git: GitRunner): Promise<{ ok: true } & State> {
  return { ok: true, ...(await updateState(repo, settings, change, git)) }
}

/** Remove something from the state, writing it only when it held that: a save of a dashboard's own may be writing the state at this moment, and a project with no state gets none for nothing. */
async function forget(repo: string, settings: Settings | undefined, without: (state: State) => State, git: GitRunner): Promise<void> {
  const state = await readState(repo, settings)
  if (without(state) !== state) await updateState(repo, settings, without, git)
}

/** An automation as the command line was given it: its name, its prompt, and the schedule flags that were typed. */
function typed(name: string, prompt: string, values: { every?: string | undefined; when?: string | undefined; 'waits-for'?: string | undefined }): NewAutomation {
  return { name, prompt, ...(values.every !== undefined ? { every: values.every } : {}), ...(values.when !== undefined ? { when: values.when } : {}), ...(values['waits-for'] !== undefined ? { waitsFor: values['waits-for'] } : {}) }
}

/** The automation of that name; refused where no skill of the project schedules it, with why when its skill's schedule cannot be read. */
async function scheduled(repo: string, plugins: PackagePlugins, name: string): Promise<Automation> {
  const schedule = await readSchedule(repo, plugins)
  const automation = schedule.automations.find(c => c.name === name)
  if (automation) return automation
  const skill = name.split(' ')[0]!
  const unreadable = schedule.unreadable.find(u => u.skill === skill)
  if (unreadable) throw new Refused(unreadable.own ? { ok: false, reason: 'unlisted-automation', automation: skill, detail: unreadable.reason } : { ok: false, reason: 'unreadable-schedule', skill, detail: unreadable.reason }, whyUnlisted(unreadable))
  throw new Refused({ ok: false, reason: 'not-scheduled', automation: name }, `no skill of this project schedules ${name}`)
}

/** The project the working directory belongs to, even from inside a copy under `.branches/`. */
function project(cwd: string, git: GitRunner): Promise<string> {
  return inRepo(() => projectRoot(cwd, git))
}
