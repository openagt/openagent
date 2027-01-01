import { attachments, isPidAlive, type Driver, type DriverReadiness, type PersonalSetup, type RunAgent } from '@openagt/agent-driver'
import { accountRotation } from '../accounts/rotation.js'
import { accountsFor, accountsPath, hasAddedAccount, noneTicked, readAccounts, usableAccounts } from '../accounts/accounts.js'
import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { constants, setPriority } from 'node:os'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { codingAgent } from '../agents.js'
import { findRun } from '../record-store.js'
import { CALLER_ENV, callerEnv, readTeam, teamPath, withRoleNow, type TeamCaller } from '@openagt/team'
import type { PackagePlugins, Settings } from '@openagt/plugins'
import type { ContextPick, RunOptions } from '../run-options.js'
import type { Profile } from '../profiles.js'
import { readPersonal } from './config.js'
import { runProfile, type SessionPicks } from './profile.js'
import { gitHostEnv, hasGitHost } from './git-host.js'
import type { RunDeps } from './leg.js'
import { namedAtStart, resumeRun, runCommand, type RunResult, type RunRequest } from './run.js'
import { runIdFrom } from '../record.js'
import { NAME_FILE_ENV, askName } from './title.js'
import { handedLine, readRunLine } from './run-line.js'
import { publishChange, runnerMark, type NO_PUBLISH } from './records.js'
import type { Publish } from '../on-git-host.js'
import { acquireRunLock, handOverRunLock, releaseRunLock, runLinePath, runStderrPath } from './run-lock.js'
import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV } from './names.js'
import { AGENT_ID_ENV } from '../folder/agent-id.js'

/**
 * The tool's process side: a run in this process, the same run detached in its own process and
 * answered at once, a resume either way, and whether a run can start here at all. State in files
 * throughout; nothing waits in memory.
 */

/** This package's executable, for the processes it spawns: the bin beside `dist/`. */
const BIN = fileURLToPath(new URL('../../bin/agent-runner', import.meta.url))

/**
 * Whether a run on the coding agent `driver` of `plugins` (the first when none is named) can
 * start on this machine, asked before it spends a checkout: what the agent says stands in the way
 * (its CLI missing or logged out: the session would die before its first turn) and warns of. What
 * this computer's host checks before a Start (`host.ts`), and what a person's run and a scheduler's
 * tick refuse on. The module that answers for the project's git host is asked whether the account
 * runs work as there can be used, `login` when one is named: a project no module answers for runs
 * fine, and one with no account there is refused. With `on`, the agent profile the run is on is
 * read too: one that ticks accounts of the agent's, none of them on this computer, is refused.
 */
export async function readyToRun(plugins: PackagePlugins, repo: string, driver: string | undefined, { login, publishes, on }: { login?: string; publishes?: boolean; on?: RunOn } = {}): Promise<DriverReadiness> {
  const agent = await codingAgent(plugins, driver)
  // An added account is a login runs use: the CLI's own is not needed beside it.
  const ready = await agent.ready({ personal: await readPersonal(repo, () => {}), addedAccount: agent.accounts !== undefined && hasAddedAccount(agent.accounts.list) })
  const missing = on && missingAccounts(await runProfile(on.profile, on.settings), agent, on.caller)
  if (missing !== undefined) ready.problems.push(missing)
  const given = await gitHostEnv(plugins, repo, login)
  // A run that publishes nothing needs no account: it goes as none, unless one was named for it.
  if (!given.ok && (login !== undefined || publishes !== false)) ready.problems.push(login !== undefined ? cannotWorkAs(login, given.error) : given.error)
  return ready
}

/** What a run is on, as {@link readyToRun} asks of it. */
export interface RunOn {
  /** Its agent profile, by its id; Default when unsaid. */
  profile?: string | undefined
  /** Where its person's agent profiles are kept. */
  settings: Settings
  /** On a machine shared by a team, whom it is for: only their accounts and the shared ones are there for it. */
  caller?: TeamCaller | undefined
}

/** Why a run cannot go as `login` at the git host, on this computer. */
function cannotWorkAs(login: string, error: string): string {
  return `This session works as @${login} at the git host, and it cannot be used here: ${error}`
}

/** The command line of a spawned run: the model, the coding agent, the publish level, the attached text, the task or the items, the base, the pull request's base, the branch and what it is for named only when the run has them, so the run's own defaults apply otherwise. */
export function runArgs(run: SpawnedRun): string[] {
  const args = ['run', run.prompt, '--id', run.id]
  if (run.startedAt !== undefined) args.push('--started', run.startedAt)
  if (run.mark) args.push('--mark')
  if (run.model !== undefined) args.push('--model', run.model)
  if (run.effort !== undefined) args.push('--effort', run.effort)
  if (run.context !== undefined) args.push('--context', String(run.context))
  if (run.driver !== undefined) args.push('--driver', run.driver)
  if (run.publish !== undefined) args.push('--publish', run.publish)
  // One argument, flag and text: a text that opens with a dash would read as a flag of its own.
  if (run.attached !== undefined) args.push(`--attach=${run.attached}`)
  if (run.task !== undefined) args.push(`--task=${run.task}`)
  for (const item of run.items ?? []) args.push(`--item=${item}`)
  for (const image of run.images ?? []) args.push('--image', image)
  for (const file of run.files ?? []) args.push('--file', file)
  if (run.base !== undefined) args.push('--base', run.base)
  if (run.inFolder) args.push('--in-folder')
  if (run.prBase !== undefined) args.push('--pr-base', run.prBase)
  if (run.branch !== undefined) args.push('--branch', run.branch)
  if (run.for !== undefined) args.push('--for', run.for)
  if (run.row !== undefined) args.push('--row', run.row)
  if (run.calledBy !== undefined) args.push('--called-by', run.calledBy)
  if (run.scheduled !== undefined && run.row !== undefined) args.push('--scheduled')
  if (run.startedBy !== undefined) args.push('--by-agent')
  // One argument, the folders one per line, each with the branch its copy starts from after a tab: the process reads them as the start did. None at all is said too: its profile's are left out.
  if (run.repos !== undefined) args.push(`--repos=${run.repos.map(repo => (repo.base !== undefined ? `${repo.from}\t${repo.base}` : repo.from)).join('\n')}`)
  // One argument, the projects as JSON: names may hold anything.
  if (run.projects !== undefined && run.projects.length > 0) args.push(`--projects=${JSON.stringify(run.projects)}`)
  return args
}

/** A run spawned in its own process, its marker already on the branch unless it is to write it itself. */
export interface SpawnedRun extends RunRequest {
  id: string
  /** When the run was asked for (`run --started`), ISO: the start on its marker, kept as its record's start. */
  startedAt?: string
  /** The run writes its own marker: a person's detached start, answered before the marker is written. */
  mark?: boolean
  /** The coding agent, by its id; the distribution's first when absent. */
  driver?: string
  /** The account it starts on, by name, among the ones its coding agent may use: put in its environment ({@link ACCOUNT_ENV}). */
  account?: string
  /** The account at the git host it works as, by its login: put in its environment ({@link GIT_ACCOUNT_ENV}). */
  gitAccount?: string
  /** What the run's process finds in its environment beside what this one has: the picks its command line does not carry. */
  env?: Readonly<Record<string, string>>
}

/** A resume spawned in its own process: the text or the answer it continues with, and who resumes it, when that is a scheduler's row. */
export interface SpawnedResume {
  id: string
  text?: string
  /** The images the text goes with, by their names in this computer's image store. */
  images?: string[]
  /** The files the text goes with, by their names in this computer's file store. */
  files?: string[]
  answer?: string
  model?: string
  effort?: string
  /** The scheduler's row that resumes the run (`run --resume --row`), kept on its mark. */
  row?: string
  /** The plugin whose skill gives that row (`run --resume --plugin`): the leg goes with it, switched on where the run is or not. */
  plugin?: string
  /** Whose words on the git host that row resumes it for (`run --resume --called-by`), by their username. */
  calledBy?: string
  /** How far the run takes its work from here on (`run --resume --publish`): a level, or `nothing`; its record's level when absent. */
  publish?: Publish | typeof NO_PUBLISH
  /** The account it goes on with, by name, among the ones its coding agent may use: put in its environment ({@link ACCOUNT_ENV}). */
  account?: string
  /** The repos its message gives the session, by their folders (`run --resume --repos`): copied into the session's folder as it goes on. */
  repos?: string[]
  /** How much conversation the session holds from here on (`run --resume --context`); the one its record keeps when absent. */
  context?: ContextPick
  /** It goes on with what waits for it ({@link waitingPath}), in order, in place of a text or an answer (`run --resume --inbox`). */
  inbox?: true
}

/** The command line of a spawned resume: the text as the argument, or the answer. */
export function resumeArgs(run: SpawnedResume): string[] {
  const args = ['run', '--resume', run.id]
  if (run.text !== undefined) args.push(run.text)
  if (run.inbox) args.push('--inbox')
  for (const image of run.images ?? []) args.push('--image', image)
  for (const file of run.files ?? []) args.push('--file', file)
  if (run.answer !== undefined) args.push('--answer', run.answer)
  if (run.model !== undefined) args.push('--model', run.model)
  if (run.effort !== undefined) args.push('--effort', run.effort)
  if (run.row !== undefined) args.push('--row', run.row)
  if (run.plugin !== undefined) args.push('--plugin', run.plugin)
  if (run.calledBy !== undefined) args.push('--called-by', run.calledBy)
  if (run.publish !== undefined) args.push('--publish', run.publish)
  if (run.repos !== undefined && run.repos.length > 0) args.push(`--repos=${run.repos.join('\n')}`)
  if (run.context !== undefined) args.push('--context', String(run.context))
  return args
}

/**
 * The run's process, detached from whoever started it: `agent-runner run <prompt> --id <id>`, its
 * stderr kept. The run's lock is taken here before the process exists and handed to it once it
 * does, so the sweep never finds the run with neither a lock nor a checkout while it boots. A
 * command line the process would refuse is refused here, before it is spawned.
 */
export async function spawnRun(repo: string, run: SpawnedRun): Promise<void> {
  await spawnRunProcess(repo, run)
}

/** A resumed run's process, detached the same way: `agent-runner run --resume <id> …`. */
export async function spawnResume(repo: string, run: SpawnedResume): Promise<void> {
  await spawnDetached(repo, run.id, resumeArgs(run), run.account)
}

/** How long {@link startRun} and {@link startResume} wait at most for the run's process to take the run. */
const TAKING_MS = 60_000

/** How often they look whether it took it. */
const TAKING_POLL_MS = 200

/**
 * A run's process spawned as {@link spawnRun} spawns it, answered once it took the run: the run's
 * record names it as its runner, a list of runs has it. A process that ended before refused the
 * run, and that is thrown, with what it said on its stderr: an account it cannot use, a distribution
 * it cannot load (#2758: every run a watcher spawned was refused at once, and the watcher went on
 * as if it ran). One still at it after `within` is taken to have it: it refused nothing so far.
 */
export async function startRun(repo: string, run: SpawnedRun, wait: { within?: number; pollMs?: number } = {}): Promise<void> {
  const from = stderrSize(repo, run.id)
  await taken(repo, run.id, await spawnRunProcess(repo, run), from, wait)
}

/** A resume's process spawned as {@link spawnResume} spawns it, answered once it took the run, as {@link startRun} answers. */
export async function startResume(repo: string, run: SpawnedResume, wait: { within?: number; pollMs?: number } = {}): Promise<void> {
  const from = stderrSize(repo, run.id)
  await taken(repo, run.id, await spawnDetached(repo, run.id, resumeArgs(run), run.account), from, wait)
}

async function spawnRunProcess(repo: string, run: SpawnedRun): Promise<ChildProcess> {
  await acquireRunLock(repo, run.id, { pid: process.pid, isAlive: isPidAlive })
  try {
    const child = await spawnDetached(repo, run.id, runArgs(run), run.account, { ...run.env, ...(run.gitAccount !== undefined ? { [GIT_ACCOUNT_ENV]: run.gitAccount } : {}) })
    await handOverRunLock(repo, run.id, process.pid, child.pid!)
    return child
  } catch (err) {
    await releaseRunLock(repo, run.id, process.pid)
    throw err
  }
}

/** How much the run's stderr holds now: what a process spawned after it says comes after. */
function stderrSize(repo: string, id: string): number {
  try {
    return statSync(runStderrPath(repo, id)).size
  } catch {
    return 0
  }
}

/** Wait until the run's record names `child` as its runner; throw what it said once it ended without. */
async function taken(repo: string, id: string, child: ChildProcess, from: number, { within = TAKING_MS, pollMs = TAKING_POLL_MS }: { within?: number; pollMs?: number }): Promise<void> {
  const ended = new Promise<void>(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) resolve()
    else child.once('exit', () => resolve())
  })
  let gone = false
  void ended.then(() => (gone = true))
  const has = async (): Promise<boolean> => {
    const card = await findRun(repo, id).catch(() => undefined)
    return card !== undefined && runnerMark(card)?.pid === child.pid
  }
  const until = Date.now() + within
  while (!gone && Date.now() < until) {
    if (await has()) return
    await Promise.race([ended, new Promise(resolve => setTimeout(resolve, pollMs))])
  }
  // A process that took the run and ended it already took it all the same.
  if (!gone || (await has())) return
  const said = (await readFile(runStderrPath(repo, id)).catch(() => Buffer.alloc(0))).subarray(from).toString('utf8').trim()
  throw new Error(`the session's process ended before the session started${said !== '' ? `: ${said.split('\n').slice(-5).join(' ')}` : ''}`)
}

/** Spawn a detached process of this tool for the run `id`, with `env` on top of this one's; resolves with it once it is spawned. A command line `run` would refuse is refused first. */
async function spawnDetached(repo: string, id: string, args: string[], account?: string, env: Readonly<Record<string, string>> = {}): Promise<ChildProcess> {
  readRunLine(args.slice(1))
  const stderrPath = runStderrPath(repo, id)
  mkdirSync(dirname(stderrPath), { recursive: true })
  const line = await handedLine(args, runLinePath(repo, id))
  const fd = openSync(stderrPath, 'a')
  const child = spawn(process.execPath, [BIN, ...line], {
    cwd: repo,
    detached: true,
    stdio: ['ignore', 'ignore', fd],
    env: { ...process.env, ...env, [AGENT_ID_ENV]: id, ...(account !== undefined ? { [ACCOUNT_ENV]: account } : {}) },
  })
  closeSync(fd)
  child.unref()
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  belowDashboard(child.pid!)
  return child
}

/**
 * Put a run's process, just spawned, below the dashboard for the processor: all it starts from then
 * on inherits it, its agent and the tests, builds and servers the agent runs. A few agents at their
 * tests fill a machine, and the dashboard on it, with a share no larger than each of theirs, answered
 * its pages late (#3189). A run gives way only while the machine is full.
 * Best effort: a process gone already is said by whoever waits on it, and one started by a process
 * lower still cannot be raised, and need not be.
 */
function belowDashboard(pid: number): void {
  try {
    setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL)
  } catch {
    // Left as it is.
  }
}

/** When the last run this process started was started, by its id. */
let lastStart = 0

/** The id of a run started now. An id is a time to the millisecond: of two started within the same one, the second takes the next. */
function newRunId(now: Date): string {
  const at = now.getTime()
  lastStart = at <= lastStart && lastStart - at < 1000 ? lastStart + 1 : at
  return runIdFrom(new Date(lastStart).toISOString())
}

/**
 * A person's run, answered at once: the run's process spawned detached, the id returned. How this
 * computer's host starts a run (`host.ts`): the page needs the id back now, not when the agent
 * ends. The run's process writes its own marker: pushing it takes seconds, and the page waits on the id.
 */
export async function detachRun(
  repo: string,
  opts: RunRequest & { driver?: string; now?: () => Date; env?: Readonly<Record<string, string>> },
  deps: { spawn?: typeof spawnRun } = {},
): Promise<{ id: string }> {
  const { now = () => new Date(), ...request } = opts
  const id = newRunId(now())
  await (deps.spawn ?? spawnRun)(repo, { ...request, id, mark: true })
  return { id }
}

/**
 * An ended run continued in its own process, and answered at once: how this computer's host
 * resumes a run (`host.ts`). A run this project has no record of is refused here, while someone is still
 * listening; everything after is the resumed run's own record.
 */
export async function detachResume(
  repo: string,
  opts: SpawnedResume,
  deps: { spawn?: typeof spawnResume } = {},
): Promise<{ id: string }> {
  if (!(await findRun(repo, opts.id))) throw new Error(`no run ${opts.id} in this project`)
  await (deps.spawn ?? spawnResume)(repo, opts)
  return { id: opts.id }
}

/** A run of the real project in this process, as the command line starts one: what it is asked, and what the command read off its flags and its environment. */
export interface ProjectRun extends RunRequest {
  /** The run's id, from whoever spawned it with its marker written; minted here when absent. */
  id?: string
  /** When the run was asked for (`run --started`), ISO; this process's clock when absent. */
  startedAt?: string
  /** A run given its id that writes its own marker all the same (`run --mark`): a person's detached start. */
  mark?: boolean
  /** The coding agent, by its id; the distribution's first when absent. */
  driver?: string
  /** The account at the git host picked for this session ({@link GIT_ACCOUNT_ENV}); its profile's when absent. */
  gitAccount?: string
  /** The profile the run is on, by its id; Default when absent. */
  profile?: string
  /** The session's picks: the plugins the run goes without, the project's skills it gets. */
  picks?: SessionPicks
  /** On a machine shared by a team, who the run is for ({@link CALLER_ENV}): their logins and the shared ones are the ones it takes. */
  caller?: TeamCaller
  log?: (line: string) => void
}

/**
 * A run of the real project, in this process, on the coding agent named (the distribution's first when none is). A
 * scheduler's run comes with its id and its marker already on the branch; a person's run mints its
 * id here and marks itself. The model is the
 * one given; none given, the coding agent starts on its own default.
 */
export async function runProject(repo: string, opts: ProjectRun, { plugins }: Pick<RunDeps, 'plugins'>): Promise<RunResult> {
  // What the run is asked, its start, its profile and its log go on to it as they are; the rest is read here.
  const { id: given, mark, driver, gitAccount, picks = {}, caller, repos: picked, ...rest } = opts
  const id = given ?? runIdFrom(new Date().toISOString())
  const log = rest.log ?? (() => {})
  const agent = await codingAgent(plugins, driver)
  const setup = await readPersonal(repo, log)
  // The profile the run is on, as the person's store keeps it: its options are the run's where the session picked none.
  const profile = await runProfile(rest.profile, plugins.settings, log)
  const accounts = accountsOn(profile, agent)
  const first = accountOn(profile, agent)
  // Kept on the run's mark from here on, as the session's own picks are: a profile changed since changes neither on a resume.
  const context = rest.context ?? profile.options['agent-driver']?.context
  const repos = picked ?? reposOn(profile, repo)
  // A run given its id was marked by whoever spawned it, unless it was told to mark itself.
  const marked = given !== undefined && mark !== true
  // The name is asked for first of all: the run's account at the git host is read by its first
  // step, which takes a second or more, and is nothing the small model naming the run needs.
  const naming = namedAtStart({ ...rest, marked }) ? askName(driverFor(agent, undefined, setup, accounts, caller, first), rest.prompt) : undefined
  const asked = gitAccount ?? (await profileLoginFor(plugins, repo, profile))
  return runCommand(repo, {
    ...rest,
    ...(context !== undefined ? { context } : {}),
    ...(repos.length > 0 ? { repos } : {}),
    ...(naming !== undefined ? { naming } : {}),
    id,
    plugins,
    marked,
    driver: driverFor(agent, id, setup, accounts, caller, first),
    profileOptions: legOptions(profile),
    ...(caller !== undefined ? { startedFor: caller } : {}),
    ...(asked !== undefined ? { gitAccount: asked } : {}),
    ...(picks.without !== undefined ? { pluginsWithout: picks.without } : {}),
    ...(picks.project !== undefined ? { projectSkills: picks.project } : {}),
    ...(picks.installed !== undefined ? { installedSkills: picks.installed } : {}),
  })
}

/**
 * Continue an ended run of the real project, in this process: the user's text, or the answer to
 * the question it ended on. The coding agent is the one the run's record names: the session
 * to resume is its own, and so is the account at the git host it worked as, when the record
 * names one; the account runs use for a run recorded with none.
 */
export async function resumeProject(
  repo: string,
  opts: SpawnedResume & { log?: (line: string) => void },
  deps: { driverFor?: typeof driverFor } & Pick<RunDeps, 'plugins'>,
): Promise<RunResult> {
  const { plugins } = deps
  const card = await findRun(repo, opts.id)
  const agent = await codingAgent(plugins, card?.driver)
  const log = opts.log ?? (() => {})
  const setup = await readPersonal(repo, log)
  const previous = card ? runnerMark(card) : undefined
  // On a machine shared by a team, the run goes on for its person, in the role the team gives them now: what is read of their picks is theirs (`callerNow`).
  const startedFor = previous?.startedFor && withRoleNow(await readTeam(teamPath(process.env)), previous.startedFor)
  if (startedFor) Object.assign(process.env, callerEnv(startedFor))
  // The profile the record names, as it stands now: its accounts on this computer. The session's picks are the record's (`run.ts` optionsOf).
  const profile = await runProfile(previous?.profile, plugins.settings, log)
  const accounts = accountsOn(profile, agent)
  // It goes on with the account it was on, else the one its profile starts on.
  const first = card?.account ?? accountOn(profile, agent)
  return resumeRun(repo, {
    id: opts.id,
    plugins,
    ...(opts.text !== undefined ? { text: opts.text } : {}),
    ...(opts.inbox ? { inbox: true as const } : {}),
    ...attachments(opts),
    ...(opts.answer !== undefined ? { answer: opts.answer } : {}),
    ...(opts.model !== undefined ? { model: opts.model } : {}),
    ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
    ...(opts.row !== undefined ? { row: opts.row } : {}),
    ...(opts.plugin !== undefined ? { plugin: opts.plugin } : {}),
    ...(opts.calledBy !== undefined ? { calledBy: opts.calledBy } : {}),
    ...(opts.publish !== undefined ? { publish: publishChange(opts.publish) ?? null } : {}),
    ...(opts.repos !== undefined && opts.repos.length > 0 ? { repos: opts.repos } : {}),
    ...(opts.context !== undefined ? { context: opts.context } : {}),
    driver: (deps.driverFor ?? driverFor)(agent, opts.id, setup, accounts, startedFor, first),
    ...(startedFor !== undefined ? { startedFor } : {}),
    profileOptions: legOptions(profile),
    ...(opts.log ? { log: opts.log } : {}),
  })
}

/** The account a run starts on, by name, when whoever started it picked one: a scheduler's pick, or the one picked for the session beside the message box. Set to nothing ({@link AUTOMATIC_ACCOUNT}), it starts on none picked, its profile's neither. */
export const ACCOUNT_ENV = 'OPENAGENT_ACCOUNT'

/**
 * The account at the git host a run works as, by its login, when whoever started it picked one
 * for this session: a dashboard's pick beside the message box. In the environment, as the
 * dashboard's other settings for a run are, so no project's `start` line has to carry it.
 */
export const GIT_ACCOUNT_ENV = 'OPENAGENT_GIT_ACCOUNT'

/**
 * The login a run on `profile` works as at the git host, where the project has one, and in a
 * session with no project, which may reach the host all the same: a profile's account at GitHub
 * means nothing in a project on another host, and such a run goes as no account rather than
 * refused. (A pick made for the session is another matter: it was made among the host's accounts,
 * and is asked for as it is.)
 */
export async function profileLoginFor(plugins: PackagePlugins, repo: string, profile: Pick<Profile, 'options'>): Promise<string | undefined> {
  const account = profile.options.github?.account
  if (account === undefined) return undefined
  return (await hasGitHost(plugins, repo)) ? account : undefined
}

/** The accounts of `agent`'s list the run's profile ticks (`RunOptions['agent-driver']`), by name, whether this computer has them or not. None ticked, or an agent with no list: nothing, for every account of the computer's. */
export function accountsOn(profile: Pick<Profile, 'options'>, agent: Pick<RunAgent, 'accounts'>): string[] | undefined {
  const list = agent.accounts?.list
  if (list === undefined) return undefined
  const picks: Record<string, unknown> = { ...profile.options['agent-driver'] }
  const named = picks[list]
  if (!Array.isArray(named)) return undefined
  const ticked = named.filter((name): name is string => typeof name === 'string')
  return ticked.length > 0 ? ticked : undefined
}

/** Why a run of `profile` cannot go on `agent` here: the profile ticks accounts of the agent's, and this computer has none of them, or none `caller` may use. */
export function missingAccounts(profile: Pick<Profile, 'name' | 'options'>, agent: Pick<RunAgent, 'accounts'>, caller?: TeamCaller, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const ticked = accountsOn(profile, agent)
  if (ticked === undefined || agent.accounts === undefined) return undefined
  const here = usableAccounts(accountsFor(readAccounts(accountsPath(agent.accounts.list, env)), caller), ticked)
  return here.length > 0 ? undefined : noneTicked(agent.accounts.service, ticked, profile.name)
}

/** The account of `agent`'s the run's profile starts on, by its name. */
export function accountOn(profile: Pick<Profile, 'options'>, agent: Pick<RunAgent, 'id'>): string | undefined {
  return profile.options['agent-driver']?.agents?.[agent.id]?.account
}

/** The repos the run's profile gives a run of `repo`, those this computer has: `repo` itself is the run's checkout, no copy. */
function reposOn(profile: Pick<Profile, 'options'>, repo: string): { name: string; from: string; base?: string }[] {
  return (profile.options['git-branches']?.repos ?? []).filter(({ from }) => from !== repo && existsSync(from))
}

/**
 * What the run's profile gives each of its legs, under the run's own picks: its options but the repos,
 * read as the run starts and kept on its mark, and how far the work goes, which whoever starts the
 * run says (an automation says its own).
 */
function legOptions(profile: Pick<Profile, 'options'>): RunOptions {
  const { publish: _publish, 'git-branches': _branches, ...options } = profile.options
  return options
}

/**
 * What whoever starts a run tells its process in the environment, and the run's process alone
 * reads: the session's picks, its profile, its accounts, the file its name comes in. Its agent
 * never gets them: they are no part of the agent's own work, and an OpenAgent the agent starts in
 * its checkout (a dashboard to try its change) would take them for its own runs' picks, and
 * refuse to continue any of them.
 */
export const RUN_PICKS_ENV: readonly string[] = [ACCOUNT_ENV, GIT_ACCOUNT_ENV, PROFILE_ENV, PLUGINS_WITHOUT_ENV, PROJECT_SKILLS_ENV, INSTALLED_SKILLS_ENV, NAME_FILE_ENV, CALLER_ENV]

/**
 * The driver of a run on `agent`, as the agent builds it for a run: unrestricted, as nobody is
 * there to approve what it does in the run's checkout. The run's id is in the agent's
 * environment, so the claim it makes names the run (the tickets skill reads `AGENT_ID`); the
 * picks this process was started with are not ({@link RUN_PICKS_ENV}).
 *
 * The coding agent starts with the person's own setup, as when started by hand, less the parts
 * this machine's config turns off (`personal:` in `config.ts`). How a part is turned off is the
 * agent's own business. `only` is the accounts of its list the run takes, all of them when absent;
 * `caller`, on a machine shared by a team, whom the run is for: only theirs and the shared ones;
 * `first`, the account it starts on where whoever started it picked none ({@link ACCOUNT_ENV}).
 */
export function driverFor(agent: RunAgent, id: string | undefined, personal: PersonalSetup, only?: string[], caller?: TeamCaller, first?: string): Driver {
  // Without an id, a driver for no run's agent: a session that only names one.
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !RUN_PICKS_ENV.includes(name)))
  if (id !== undefined) env[AGENT_ID_ENV] = id
  // On the computer's accounts of the agent's list, or the few the run's profile names, the next free one taking over at a limit; the one to start on, when whoever started the run said.
  const prefer = process.env[ACCOUNT_ENV]?.trim() ?? first
  const accounts = agent.accounts ? accountRotation(agent.accounts, { ...(prefer ? { prefer } : {}), ...(only ? { only } : {}), ...(caller ? { caller } : {}) }) : undefined
  return agent.driver({ env, personal, ...(accounts ? { accounts } : {}) })
}
