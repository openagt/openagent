import { attachments, isPidAlive, type Driver, type DriverReadiness, type PersonalSetup, type AgentProvider } from '@openagt/agent-driver'
import { accountRotation } from '../accounts/rotation.js'
import { accountsFor, accountsPath, hasAddedAccount, noneTicked, readAccounts, usableAccounts } from '../accounts/accounts.js'
import { spawn, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { constants, setPriority } from 'node:os'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { agentProvider } from '../agents.js'
import { findSession } from '../record-store.js'
import { CALLER_ENV, callerEnv, readTeam, teamPath, withRoleNow, type TeamCaller } from '@openagt/team'
import type { PackagePlugins, Settings } from '@openagt/plugins'
import type { ContextPick, SessionOptions } from '../session-options.js'
import type { Profile } from '../profiles.js'
import { readPersonal } from './config.js'
import { sessionProfile, type SessionPicks } from './profile.js'
import { gitHostEnv, hasGitHost } from './git-host.js'
import type { SessionDeps } from './leg.js'
import { namedAtStart, resumeSession, runSession, type SessionResult, type SessionRequest } from './session.js'
import { sessionIdFrom } from '../record.js'
import { NAME_FILE_ENV, askName } from './title.js'
import { handedLine, readRunLine } from './run-line.js'
import { publishChange, runnerMark, type NO_PUBLISH } from './records.js'
import type { Publish } from '../on-git-host.js'
import { acquireSessionLock, handOverSessionLock, releaseSessionLock, sessionLinePath, sessionStderrPath } from './session-lock.js'
import { INSTALLED_SKILLS_ENV, PLUGINS_WITHOUT_ENV, PROFILE_ENV, PROJECT_SKILLS_ENV } from './names.js'
import { SESSION_ID_ENV } from '../folder/session-id.js'

/**
 * The tool's process side: a session in this process, the same session detached in its own process and
 * answered at once, a resume either way, and whether a session can start here at all. State in files
 * throughout; nothing waits in memory.
 */

/** This package's executable, for the processes it spawns: the bin beside `dist/`. */
const BIN = fileURLToPath(new URL('../../bin/agent-runner', import.meta.url))

/**
 * Whether a session on the agent provider `driver` of `plugins` (the first when none is named) can
 * start on this computer, asked before it spends a copy: what the agent says stands in the way
 * (its CLI missing or signed out: the session would die before its first turn) and warns of. What
 * this computer's host checks before a Start (`host.ts`), and what a person's session and a scheduler's
 * tick refuse on. The module that answers for the project's git host is asked whether the account
 * sessions work as there can be used, `login` when one is named: a project no module answers for sessions
 * fine, and one with no account there is refused. With `on`, the agent profile the session is on is
 * read too: one that ticks accounts of the agent's, none of them on this computer, is refused.
 */
export async function readyToRun(plugins: PackagePlugins, repo: string, driver: string | undefined, { login, publishes, on }: { login?: string; publishes?: boolean; on?: SessionOn } = {}): Promise<DriverReadiness> {
  const agent = await agentProvider(plugins, driver)
  // An added account is a login sessions use: the CLI's own is not needed beside it.
  const ready = await agent.ready({ personal: await readPersonal(repo, () => {}), addedAccount: agent.accounts !== undefined && hasAddedAccount(agent.accounts.list) })
  const missing = on && missingAccounts(await sessionProfile(on.profile, on.settings), agent, on.caller)
  if (missing !== undefined) ready.problems.push(missing)
  const given = await gitHostEnv(plugins, repo, login)
  // A session that publishes nothing needs no account: it goes as none, unless one was named for it.
  if (!given.ok && (login !== undefined || publishes !== false)) ready.problems.push(login !== undefined ? cannotWorkAs(login, given.error) : given.error)
  return ready
}

/** What a session is on, as {@link readyToRun} asks of it. */
export interface SessionOn {
  /** Its agent profile, by its id; Default when unsaid. */
  profile?: string | undefined
  /** Where its person's agent profiles are kept. */
  settings: Settings
  /** On a computer shared by a team, whom it is for: only their accounts and the shared ones are there for it. */
  caller?: TeamCaller | undefined
}

/** Why a session cannot go as `login` at the git host, on this computer. */
function cannotWorkAs(login: string, error: string): string {
  return `This session works as @${login} at the git host, and it cannot be used here: ${error}`
}

/** The command line of a spawned session: the model, the agent provider, the publish level, the attached text, the task or the items, the base, the pull request's base, the branch and what it is for named only when the session has them, so the session's own defaults apply otherwise. */
export function runArgs(session: SpawnedSession): string[] {
  const args = ['run', session.prompt, '--id', session.id]
  if (session.startedAt !== undefined) args.push('--started', session.startedAt)
  if (session.mark) args.push('--mark')
  if (session.model !== undefined) args.push('--model', session.model)
  if (session.effort !== undefined) args.push('--effort', session.effort)
  if (session.context !== undefined) args.push('--context', String(session.context))
  if (session.driver !== undefined) args.push('--driver', session.driver)
  if (session.publish !== undefined) args.push('--publish', session.publish)
  // One argument, flag and text: a text that opens with a dash would read as a flag of its own.
  if (session.attached !== undefined) args.push(`--attach=${session.attached}`)
  if (session.task !== undefined) args.push(`--task=${session.task}`)
  for (const item of session.items ?? []) args.push(`--item=${item}`)
  for (const image of session.images ?? []) args.push('--image', image)
  for (const file of session.files ?? []) args.push('--file', file)
  if (session.base !== undefined) args.push('--base', session.base)
  if (session.inFolder) args.push('--in-folder')
  if (session.prBase !== undefined) args.push('--pr-base', session.prBase)
  if (session.branch !== undefined) args.push('--branch', session.branch)
  if (session.for !== undefined) args.push('--for', session.for)
  if (session.automation !== undefined) args.push('--automation', session.automation)
  if (session.calledBy !== undefined) args.push('--called-by', session.calledBy)
  if (session.scheduled !== undefined && session.automation !== undefined) args.push('--scheduled')
  if (session.startedBy !== undefined) args.push('--by-agent')
  // One argument, the folders one per line, each with the branch its copy starts from after a tab: the process reads them as the start did. None at all is said too: its profile's are left out.
  if (session.repos !== undefined) args.push(`--repos=${session.repos.map(repo => (repo.base !== undefined ? `${repo.from}\t${repo.base}` : repo.from)).join('\n')}`)
  // One argument, the projects as JSON: names may hold anything.
  if (session.projects !== undefined && session.projects.length > 0) args.push(`--projects=${JSON.stringify(session.projects)}`)
  return args
}

/** A session spawned in its own process, its marker already on the branch unless it is to write it itself. */
export interface SpawnedSession extends SessionRequest {
  id: string
  /** When the session was asked for (`run --started`), ISO: the start on its marker, kept as its record's start. */
  startedAt?: string
  /** The session writes its own marker: a person's detached start, answered before the marker is written. */
  mark?: boolean
  /** The agent provider, by its id; the distribution's first when absent. */
  driver?: string
  /** The account it starts on, by name, among the ones its agent provider may use: put in its environment ({@link ACCOUNT_ENV}). */
  account?: string
  /** The account at the git host it works as, by its login: put in its environment ({@link GIT_ACCOUNT_ENV}). */
  gitAccount?: string
  /** What the session's process finds in its environment beside what this one has: the picks its command line does not carry. */
  env?: Readonly<Record<string, string>>
}

/** A resume spawned in its own process: the text or the answer it continues with, and who resumes it, when that is an automation. */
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
  /** The automation that resumes the session (`run --resume --automation`), kept on its mark. */
  automation?: string
  /** The plugin whose skill gives that automation (`run --resume --plugin`): the leg goes with it, switched on where the session is or not. */
  plugin?: string
  /** Whose words on the git host that automation resumes it for (`run --resume --called-by`), by their username. */
  calledBy?: string
  /** How far the session takes its work from here on (`run --resume --publish`): a level, or `nothing`; its record's level when absent. */
  publish?: Publish | typeof NO_PUBLISH
  /** The account it goes on with, by name, among the ones its agent provider may use: put in its environment ({@link ACCOUNT_ENV}). */
  account?: string
  /** The repos its message gives the session, by their folders (`run --resume --repos`): copied into the session's folder as it goes on. */
  repos?: string[]
  /** How much conversation the session holds from here on (`run --resume --context`); the one its record keeps when absent. */
  context?: ContextPick
  /** It goes on with what waits for it ({@link waitingPath}), in order, in place of a text or an answer (`run --resume --inbox`). */
  inbox?: true
}

/** The command line of a spawned resume: the text as the argument, or the answer. */
export function resumeArgs(session: SpawnedResume): string[] {
  const args = ['run', '--resume', session.id]
  if (session.text !== undefined) args.push(session.text)
  if (session.inbox) args.push('--inbox')
  for (const image of session.images ?? []) args.push('--image', image)
  for (const file of session.files ?? []) args.push('--file', file)
  if (session.answer !== undefined) args.push('--answer', session.answer)
  if (session.model !== undefined) args.push('--model', session.model)
  if (session.effort !== undefined) args.push('--effort', session.effort)
  if (session.automation !== undefined) args.push('--automation', session.automation)
  if (session.plugin !== undefined) args.push('--plugin', session.plugin)
  if (session.calledBy !== undefined) args.push('--called-by', session.calledBy)
  if (session.publish !== undefined) args.push('--publish', session.publish)
  if (session.repos !== undefined && session.repos.length > 0) args.push(`--repos=${session.repos.join('\n')}`)
  if (session.context !== undefined) args.push('--context', String(session.context))
  return args
}

/**
 * The session's process, detached from whoever started it: `agent-runner run <prompt> --id <id>`, its
 * stderr kept. The session's lock is taken here before the process exists and handed to it once it
 * does, so the sweep never finds the session with neither a lock nor a copy while it boots. A
 * command line the process would refuse is refused here, before it is spawned.
 */
export async function spawnSession(repo: string, session: SpawnedSession): Promise<void> {
  await spawnSessionProcess(repo, session)
}

/** A resumed session's process, detached the same way: `agent-runner run --resume <id> …`. */
export async function spawnResume(repo: string, session: SpawnedResume): Promise<void> {
  await spawnDetached(repo, session.id, resumeArgs(session), session.account)
}

/** How long {@link startSession} and {@link startResume} wait at most for the session's process to take the session. */
const TAKING_MS = 60_000

/** How often they look whether it took it. */
const TAKING_POLL_MS = 200

/**
 * A session's process spawned as {@link spawnSession} spawns it, answered once it took the session: the session's
 * record names it as its runner, a list of sessions has it. A process that ended before refused the
 * session, and that is thrown, with what it said on its stderr: an account it cannot use, a distribution
 * it cannot load (#2758: every session a watcher spawned was refused at once, and the watcher went on
 * as if it ran). One still at it after `within` is taken to have it: it refused nothing so far.
 */
export async function startSession(repo: string, session: SpawnedSession, wait: { within?: number; pollMs?: number } = {}): Promise<void> {
  const from = stderrSize(repo, session.id)
  await taken(repo, session.id, await spawnSessionProcess(repo, session), from, wait)
}

/** A resume's process spawned as {@link spawnResume} spawns it, answered once it took the session, as {@link startSession} answers. */
export async function startResume(repo: string, session: SpawnedResume, wait: { within?: number; pollMs?: number } = {}): Promise<void> {
  const from = stderrSize(repo, session.id)
  await taken(repo, session.id, await spawnDetached(repo, session.id, resumeArgs(session), session.account), from, wait)
}

async function spawnSessionProcess(repo: string, session: SpawnedSession): Promise<ChildProcess> {
  await acquireSessionLock(repo, session.id, { pid: process.pid, isAlive: isPidAlive })
  try {
    const child = await spawnDetached(repo, session.id, runArgs(session), session.account, { ...session.env, ...(session.gitAccount !== undefined ? { [GIT_ACCOUNT_ENV]: session.gitAccount } : {}) })
    await handOverSessionLock(repo, session.id, process.pid, child.pid!)
    return child
  } catch (err) {
    await releaseSessionLock(repo, session.id, process.pid)
    throw err
  }
}

/** How much the session's stderr holds now: what a process spawned after it says comes after. */
function stderrSize(repo: string, id: string): number {
  try {
    return statSync(sessionStderrPath(repo, id)).size
  } catch {
    return 0
  }
}

/** Wait until the session's record names `child` as its runner; throw what it said once it ended without. */
async function taken(repo: string, id: string, child: ChildProcess, from: number, { within = TAKING_MS, pollMs = TAKING_POLL_MS }: { within?: number; pollMs?: number }): Promise<void> {
  const ended = new Promise<void>(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) resolve()
    else child.once('exit', () => resolve())
  })
  let gone = false
  void ended.then(() => (gone = true))
  const has = async (): Promise<boolean> => {
    const card = await findSession(repo, id).catch(() => undefined)
    return card !== undefined && runnerMark(card)?.pid === child.pid
  }
  const until = Date.now() + within
  while (!gone && Date.now() < until) {
    if (await has()) return
    await Promise.race([ended, new Promise(resolve => setTimeout(resolve, pollMs))])
  }
  // A process that took the session and ended it already took it all the same.
  if (!gone || (await has())) return
  const said = (await readFile(sessionStderrPath(repo, id)).catch(() => Buffer.alloc(0))).subarray(from).toString('utf8').trim()
  throw new Error(`the session's process ended before the session started${said !== '' ? `: ${said.split('\n').slice(-5).join(' ')}` : ''}`)
}

/** Spawn a detached process of this tool for the session `id`, with `env` on top of this one's; resolves with it once it is spawned. A command line `run` would refuse is refused first. */
async function spawnDetached(repo: string, id: string, args: string[], account?: string, env: Readonly<Record<string, string>> = {}): Promise<ChildProcess> {
  readRunLine(args.slice(1))
  const stderrPath = sessionStderrPath(repo, id)
  mkdirSync(dirname(stderrPath), { recursive: true })
  const line = await handedLine(args, sessionLinePath(repo, id))
  const fd = openSync(stderrPath, 'a')
  const child = spawn(process.execPath, [BIN, ...line], {
    cwd: repo,
    detached: true,
    stdio: ['ignore', 'ignore', fd],
    env: { ...process.env, ...env, [SESSION_ID_ENV]: id, ...(account !== undefined ? { [ACCOUNT_ENV]: account } : {}) },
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
 * Put a session's process, just spawned, below the dashboard for the processor: all it starts from then
 * on inherits it, its agent and the tests, builds and servers the agent runs. A few agents at their
 * tests fill a computer, and the dashboard on it, with a share no larger than each of theirs, answered
 * its pages late (#3189). A session gives way only while the computer is full.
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

/** When the last session this process started was started, by its id. */
let lastStart = 0

/** The id of a session started now. An id is a time to the millisecond: of two started within the same one, the second takes the next. */
function newSessionId(now: Date): string {
  const at = now.getTime()
  lastStart = at <= lastStart && lastStart - at < 1000 ? lastStart + 1 : at
  return sessionIdFrom(new Date(lastStart).toISOString())
}

/**
 * A person's session, answered at once: the session's process spawned detached, the id returned. How this
 * computer's host starts a session (`host.ts`): the page needs the id back now, not when the agent
 * ends. The session's process writes its own marker: pushing it takes seconds, and the page waits on the id.
 */
export async function detachSession(
  repo: string,
  opts: SessionRequest & { driver?: string; now?: () => Date; env?: Readonly<Record<string, string>> },
  deps: { spawn?: typeof spawnSession } = {},
): Promise<{ id: string }> {
  const { now = () => new Date(), ...request } = opts
  const id = newSessionId(now())
  await (deps.spawn ?? spawnSession)(repo, { ...request, id, mark: true })
  return { id }
}

/**
 * An ended session continued in its own process, and answered at once: how this computer's host
 * resumes a session (`host.ts`). A session this project has no record of is refused here, while someone is still
 * listening; everything after is the resumed session's own record.
 */
export async function detachResume(
  repo: string,
  opts: SpawnedResume,
  deps: { spawn?: typeof spawnResume } = {},
): Promise<{ id: string }> {
  if (!(await findSession(repo, opts.id))) throw new Error(`no session ${opts.id} in this project`)
  await (deps.spawn ?? spawnResume)(repo, opts)
  return { id: opts.id }
}

/** A session of the real project in this process, as the command line starts one: what it is asked, and what the command read off its flags and its environment. */
export interface ProjectSession extends SessionRequest {
  /** The session's id, from whoever spawned it with its marker written; minted here when absent. */
  id?: string
  /** When the session was asked for (`run --started`), ISO; this process's clock when absent. */
  startedAt?: string
  /** A session given its id that writes its own marker all the same (`run --mark`): a person's detached start. */
  mark?: boolean
  /** The agent provider, by its id; the distribution's first when absent. */
  driver?: string
  /** The account at the git host picked for this session ({@link GIT_ACCOUNT_ENV}); its profile's when absent. */
  gitAccount?: string
  /** The profile the session is on, by its id; Default when absent. */
  profile?: string
  /** The session's picks: the plugins the session goes without, the project's skills it gets. */
  picks?: SessionPicks
  /** On a computer shared by a team, who the session is for ({@link CALLER_ENV}): their logins and the shared ones are the ones it takes. */
  caller?: TeamCaller
  log?: (line: string) => void
}

/**
 * A session of the real project, in this process, on the agent provider named (the distribution's first when none is). A
 * scheduler's session comes with its id and its marker already on the branch; a person's session mints its
 * id here and marks itself. The model is the
 * one given; none given, the agent provider starts on its own default.
 */
export async function runProject(repo: string, opts: ProjectSession, { plugins }: Pick<SessionDeps, 'plugins'>): Promise<SessionResult> {
  // What the session is asked, its start, its profile and its log go on to it as they are; the rest is read here.
  const { id: given, mark, driver, gitAccount, picks = {}, caller, repos: picked, ...rest } = opts
  const id = given ?? sessionIdFrom(new Date().toISOString())
  const log = rest.log ?? (() => {})
  const agent = await agentProvider(plugins, driver)
  const setup = await readPersonal(repo, log)
  // The profile the session is on, as the person's store keeps it: its options are the session's where the session picked none.
  const profile = await sessionProfile(rest.profile, plugins.settings, log)
  const accounts = accountsOn(profile, agent)
  const first = accountOn(profile, agent)
  // Kept on the session's mark from here on, as the session's own picks are: a profile changed since changes neither on a resume.
  const context = rest.context ?? profile.options['agent-driver']?.context
  const repos = picked ?? reposOn(profile, repo)
  // A session given its id was marked by whoever spawned it, unless it was told to mark itself.
  const marked = given !== undefined && mark !== true
  // The name is asked for first of all: the session's account at the git host is read by its first
  // step, which takes a second or more, and is nothing the small model naming the session needs.
  const naming = namedAtStart({ ...rest, marked }) ? askName(driverFor(agent, undefined, setup, accounts, caller, first), rest.prompt, rest.model) : undefined
  const asked = gitAccount ?? (await profileLoginFor(plugins, repo, profile))
  return runSession(repo, {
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
 * Continue an ended session of the real project, in this process: the user's text, or the answer to
 * the question it ended on. The agent provider is the one the session's record names: the session
 * to resume is its own, and so is the account at the git host it worked as, when the record
 * names one; the account sessions use for a session recorded with none.
 */
export async function resumeProject(
  repo: string,
  opts: SpawnedResume & { log?: (line: string) => void },
  deps: { driverFor?: typeof driverFor } & Pick<SessionDeps, 'plugins'>,
): Promise<SessionResult> {
  const { plugins } = deps
  const card = await findSession(repo, opts.id)
  const agent = await agentProvider(plugins, card?.driver)
  const log = opts.log ?? (() => {})
  const setup = await readPersonal(repo, log)
  const previous = card ? runnerMark(card) : undefined
  // On a computer shared by a team, the session goes on for its person, in the role the team gives them now: what is read of their picks is theirs (`callerNow`).
  const startedFor = previous?.startedFor && withRoleNow(await readTeam(teamPath(process.env)), previous.startedFor)
  if (startedFor) Object.assign(process.env, callerEnv(startedFor))
  // The profile the record names, as it stands now: its accounts on this computer. The session's picks are the record's (`session.ts` optionsOf).
  const profile = await sessionProfile(previous?.profile, plugins.settings, log)
  const accounts = accountsOn(profile, agent)
  // It goes on with the account it was on, else the one its profile starts on.
  const first = card?.account ?? accountOn(profile, agent)
  return resumeSession(repo, {
    id: opts.id,
    plugins,
    ...(opts.text !== undefined ? { text: opts.text } : {}),
    ...(opts.inbox ? { inbox: true as const } : {}),
    ...attachments(opts),
    ...(opts.answer !== undefined ? { answer: opts.answer } : {}),
    ...(opts.model !== undefined ? { model: opts.model } : {}),
    ...(opts.effort !== undefined ? { effort: opts.effort } : {}),
    ...(opts.automation !== undefined ? { automation: opts.automation } : {}),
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

/** The account a session starts on, by name, when whoever started it picked one: a scheduler's pick, or the one picked for the session beside the message box. Set to nothing ({@link AUTOMATIC_ACCOUNT}), it starts on none picked, its profile's neither. */
export const ACCOUNT_ENV = 'OPENAGENT_ACCOUNT'

/**
 * The account at the git host a session works as, by its login, when whoever started it picked one
 * for this session: a dashboard's pick beside the message box. In the environment, as the
 * dashboard's other settings for a session are, so no project's `start` line has to carry it.
 */
export const GIT_ACCOUNT_ENV = 'OPENAGENT_GIT_ACCOUNT'

/**
 * The login a session on `profile` works as at the git host, where the project has one, and in a
 * session with no project, which may reach the host all the same: a profile's account at GitHub
 * means nothing in a project on another host, and such a session goes as no account rather than
 * refused. (A pick made for the session is another matter: it was made among the host's accounts,
 * and is asked for as it is.)
 */
export async function profileLoginFor(plugins: PackagePlugins, repo: string, profile: Pick<Profile, 'options'>): Promise<string | undefined> {
  const account = profile.options.github?.account
  if (account === undefined) return undefined
  return (await hasGitHost(plugins, repo)) ? account : undefined
}

/** The accounts of `agent`'s list the session's profile ticks (`SessionOptions['agent-driver']`), by name, whether this computer has them or not. None ticked, or an agent with no list: nothing, for every account of the computer's. */
export function accountsOn(profile: Pick<Profile, 'options'>, agent: Pick<AgentProvider, 'accounts'>): string[] | undefined {
  const list = agent.accounts?.list
  if (list === undefined) return undefined
  const picks: Record<string, unknown> = { ...profile.options['agent-driver'] }
  const named = picks[list]
  if (!Array.isArray(named)) return undefined
  const ticked = named.filter((name): name is string => typeof name === 'string')
  return ticked.length > 0 ? ticked : undefined
}

/** Why a session of `profile` cannot go on `agent` here: the profile ticks accounts of the agent's, and this computer has none of them, or none `caller` may use. */
export function missingAccounts(profile: Pick<Profile, 'name' | 'options'>, agent: Pick<AgentProvider, 'accounts'>, caller?: TeamCaller, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const ticked = accountsOn(profile, agent)
  if (ticked === undefined || agent.accounts === undefined) return undefined
  const here = usableAccounts(accountsFor(readAccounts(accountsPath(agent.accounts.list, env)), caller), ticked)
  return here.length > 0 ? undefined : noneTicked(agent.accounts.service, ticked, profile.name)
}

/** The account of `agent`'s the session's profile starts on, by its name. */
export function accountOn(profile: Pick<Profile, 'options'>, agent: Pick<AgentProvider, 'id'>): string | undefined {
  return profile.options['agent-driver']?.agents?.[agent.id]?.account
}

/** The repos the session's profile gives a session of `repo`, those this computer has: `repo` itself is the session's project, which it has a copy of already. */
function reposOn(profile: Pick<Profile, 'options'>, repo: string): { name: string; from: string; base?: string }[] {
  return (profile.options['git-branches']?.repos ?? []).filter(({ from }) => from !== repo && existsSync(from))
}

/**
 * What the session's profile gives each of its legs, under the session's own picks: its options but the repos,
 * read as the session starts and kept on its mark, and how far the work goes, which whoever starts the
 * session says (an automation says its own).
 */
function legOptions(profile: Pick<Profile, 'options'>): SessionOptions {
  const { publish: _publish, 'git-branches': _branches, ...options } = profile.options
  return options
}

/**
 * What whoever starts a session tells its process in the environment, and the session's process alone
 * reads: the session's picks, its profile, its accounts, the file its name comes in. Its agent
 * never gets them: they are no part of the agent's own work, and an OpenAgent the agent starts in
 * its copy (a dashboard to try its change) would take them for its own sessions' picks, and
 * refuse to continue any of them.
 */
export const SESSION_PICKS_ENV: readonly string[] = [ACCOUNT_ENV, GIT_ACCOUNT_ENV, PROFILE_ENV, PLUGINS_WITHOUT_ENV, PROJECT_SKILLS_ENV, INSTALLED_SKILLS_ENV, NAME_FILE_ENV, CALLER_ENV]

/**
 * The driver of a session on `agent`, as the agent builds it for a session: unrestricted, as nobody is
 * there to approve what it does in the session's copy. The session's id is in the agent's
 * environment, so the claim it makes names the session (the tickets skill reads `OPENAGENT_SESSION_ID`); the
 * picks this process was started with are not ({@link SESSION_PICKS_ENV}).
 *
 * The agent provider starts with the person's own setup, as when started by hand, less the parts
 * this computer's config turns off (`personal:` in `config.ts`). How a part is turned off is the
 * agent's own business. `only` is the accounts of its list the session takes, all of them when absent;
 * `caller`, on a computer shared by a team, whom the session is for: only theirs and the shared ones;
 * `first`, the account it starts on where whoever started it picked none ({@link ACCOUNT_ENV}).
 */
export function driverFor(agent: AgentProvider, id: string | undefined, personal: PersonalSetup, only?: string[], caller?: TeamCaller, first?: string): Driver {
  // Without an id, a driver for no session's agent: a session that only names one.
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_PICKS_ENV.includes(name)))
  if (id !== undefined) env[SESSION_ID_ENV] = id
  // On the computer's accounts of the agent's list, or the few the session's profile names, the next free one taking over at a limit; the one to start on, when whoever started the session said.
  const prefer = process.env[ACCOUNT_ENV]?.trim() ?? first
  const accounts = agent.accounts ? accountRotation(agent.accounts, { ...(prefer ? { prefer } : {}), ...(only ? { only } : {}), ...(caller ? { caller } : {}) }) : undefined
  return agent.driver({ env, personal, ...(accounts ? { accounts } : {}) })
}
