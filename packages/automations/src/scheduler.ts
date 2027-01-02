import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { hostname } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { accountsFor, accountsPath, preferredFirst, readAccounts, copyHome, findCopiedSession, findSession, codingAgents, gitHostEnv, defaultsFor, lockHolder, computerBooted, readAccountUsage, readyToRun, sessionIdFrom, spawnResume, spawnSession, startsOn, sweep, withdrawMarker, writeMarker, type SessionCard } from '@openagt/sessions'
import { isPidAlive, type AgentAccount, type DriverReadiness } from '@openagt/agent-driver'
import { callerEnv, guestOf, ownersOf, readTeam, teammateOf, teamPath, withRoleNow, type TeamCaller } from '@openagt/team'
import { originUrl, remoteHostOf, nodeGitRunner, type GitRunner } from '@openagt/git'
import { sessionsHome } from '@openagt/local-data'
import { settingsAs, type PackagePlugins, type Settings } from '@openagt/plugins'
import { AGENTS, AGENT_LABELS, CHECK_TIMEOUT_MS, DEFAULT_AGENT, GLANCE_MS, NOW_CHECK_TIMEOUT_MS, SCHEDULER_LOG, TICK_MS, isAgent, isTime, type AgentName } from './names.js'
import { inFlight, lastSessions, lastStart, type LastSession } from './records.js'
import { readSchedule, type Schedule, type Automation, type Unlisted } from './schedule.js'
import { isSwitchedOn, listed, namesGivenUp, readState, stateDir, updateState, withoutListed, withoutName, withoutPid, withStarts, type KeptState, type ListedAutomation, type State, type TickRecord } from './state.js'
import { atStartOf, startRef } from './start-point.js'
import { automationRoom } from './automation-room.js'
import type { Handed } from './handed.js'
import { sharedInGit } from './automation.js'
import { glance, mayGoOn, startNow, tick, type MayStartDeps, type StartedNow, type TickDeps } from './tick.js'
import { runCheck } from './check.js'
import { Signals } from './signals.js'

/**
 * `git`, its fetches going as the account sessions use at the git host (`gitHostEnv`), never the
 * person's own login: with no account to go as, a fetch is refused, and the start point is this
 * clone's own copy, as offline. A remote that is a folder on this disk is fetched as it is.
 */
export function fetchingAsSessionsAccount(repo: string, plugins: PackagePlugins, git: GitRunner, asAccount: (env: Record<string, string>) => GitRunner = nodeGitRunner): GitRunner {
  return async (args, cwd) => {
    if (args[0] !== 'fetch') return git(args, cwd)
    // A remote that is a folder on this disk asks no login.
    const url = await originUrl(cwd, git)
    if (!url || remoteHostOf(url) === undefined) return git(args, cwd)
    const account = await gitHostEnv(plugins, repo)
    if (!account.ok) throw new Error(account.error)
    if (!account.env['GIT_CONFIG_COUNT']) throw new Error('no account of OpenAgent\'s to fetch as')
    return asAccount(account.env)(args, cwd)
  }
}

/**
 * The tool's process side (#1774): a tick wired to the real project, and the scheduler's own small
 * process that ticks every minute between `start` and `stop`. A due automation is a session of
 * `agent-runner`, spawned in its own process. State in files throughout; the process holds nothing
 * a restart would lose.
 */

/** This package's command, `scheduler`: the bin beside `dist/`, for the scheduler's own process and for the page that runs it. */
export const SCHEDULER_BIN = fileURLToPath(new URL('../bin/scheduler', import.meta.url))

/** What a tick of the real project is run with: what OpenAgent handed it, and where whoever runs it says, its git (node's, else), where its lines go (nowhere, else), and whether the scheduler was told to stop. */
interface Wiring extends Handed {
  git?: GitRunner
  log?: (line: string) => void
  stopped?: () => boolean
}

/**
 * The PATH a check runs with: the folders of the commands the plugins' skills name first, as on their sessions' agents', so a
 * check runs `github-auto-reply` or `tickets` by name, never through `npx`, which looks on npm, where it is not.
 */
export function checkPath(schedule: Pick<Schedule, 'commandDirs'>, path: string | undefined): string {
  const dirs = schedule.commandDirs ?? []
  return [...dirs, ...(path ?? '').split(delimiter).filter(dir => dir !== '' && !dirs.includes(dir))].join(delimiter)
}

/**
 * A check run as a tick runs it, the same for a person trying a line: as the account sessions work as
 * at the git host, never the person's own `gh`, with the plugins' commands on its PATH. With no
 * account to go as, nothing is asked.
 */
export function checkAsSessions(plugins: PackagePlugins, schedule: Pick<Schedule, 'commandDirs'>): typeof runCheck {
  return async (repo, shell, timeoutMs, lastRun, switchedOn) => {
    const env = await checkEnv(repo, plugins, schedule)
    return typeof env === 'string' ? { ok: false, stdout: '', stderr: env } : runCheck(repo, shell, timeoutMs, lastRun, switchedOn, env)
  }
}

/** The environment a check runs with, or why there is none. */
async function checkEnv(repo: string, plugins: PackagePlugins, schedule: Pick<Schedule, 'commandDirs'>): Promise<Record<string, string> | string> {
  const account = await gitHostEnv(plugins, repo)
  return account.ok ? { ...account.env, PATH: checkPath(schedule, account.env['PATH'] ?? process.env['PATH']) } : account.error
}

/**
 * Where a session an automation's check names goes on: the project, for one of its own; for a session of elsewhere
 * that worked on a copy of it, whose pull request the check found (`github-auto-reply`), where it
 * was started: its own project (#2770), or the sessions home for a session with no project.
 */
export async function sessionHome(repo: string, id: string): Promise<string> {
  if ((await findSession(repo, id)) !== undefined) return repo
  const copied = await findCopiedSession(repo, id).catch(() => undefined)
  return copied !== undefined ? copyHome(copied) : sessionsHome()
}

/** The list each coding agent's accounts are kept in; an agent without one runs on its own logins. */
const ACCOUNT_LISTS: Partial<Record<AgentName, Parameters<typeof accountsPath>[0]>> = { 'claude-code': 'claude', codex: 'codex' }

/** A coding agent's accounts on this computer, none for one that keeps no list of them, in the order its sessions try them: `first`, the one their person's Default profile starts on, then the others, the person's own login among them. A session for `caller`, a teammate, takes theirs and the shared ones. */
export function agentAccounts(agent: AgentName, caller?: TeamCaller, first?: string): AgentAccount[] {
  const list = ACCOUNT_LISTS[agent]
  return list === undefined ? [] : preferredFirst(accountsFor(readAccounts(accountsPath(list)), caller), first)
}

/** What the Default profile of the person whose OpenAgent started this scheduler gives a session on `agent`, or the teammate's a session is for: nothing outside OpenAgent, where there are no settings. */
async function defaultsOf(settings: Settings | undefined, agent: AgentName, caller?: TeamCaller): Promise<{ model?: string; effort?: string; account?: string }> {
  return settings ? defaultsFor(caller !== undefined ? settingsAs(settings, caller) : settings, agent) : {}
}

/** What a session on `agent` in `repo` is on where `named` leaves its model or its effort out: what that coding agent runs where nothing is picked, as a session started from the launcher; `named` as it is outside OpenAgent, where no coding agent is handed down. */
async function startsOnOf(repo: string, plugins: PackagePlugins, agent: AgentName, named: { model?: string; effort?: string }): Promise<{ model?: string; effort?: string }> {
  const on = (await codingAgents(plugins)).find(one => one.id === agent)
  return on ? startsOn(on, named, repo) : named
}

/** Whether a session on `agent` can start in `repo`, asked as {@link readyToRun} asks it. An agent no plugin that is on gives says so: a row stays on it while its plugin is off. */
export async function agentReady(plugins: PackagePlugins, repo: string, agent: AgentName, asked?: Parameters<typeof readyToRun>[3]): Promise<DriverReadiness> {
  if ((await codingAgents(plugins)).some(one => one.id === agent)) return readyToRun(plugins, repo, agent, asked)
  return { problems: [`${AGENT_LABELS[agent]} is switched off: switch its plugin on in Settings › Plugins.`], warnings: [] }
}

/** What says whether a session of `repo` may go now, on the real project: its coding agent, its accounts, and the plugins that limit automations. */
function mayStartDeps(repo: string, { plugins, settings, stopped }: Wiring): MayStartDeps {
  return {
    now: () => new Date(),
    ready: (agent, { caller, profile }) => agentReady(plugins, repo, agent, settings !== undefined ? { on: { profile, caller, settings: caller !== undefined ? settingsAs(settings, caller) : settings } } : {}),
    // All of the person's accounts on the agent; a teammate's and the shared ones for a session that is theirs.
    accounts: async (agent, caller) => agentAccounts(agent, caller, (await defaultsOf(settings, agent, caller)).account),
    usage: (agent, account) => readAccountUsage(plugins, agent, account),
    // Where the plugins that limit unattended work let a session go, the usage limit's among them.
    limit: async args => (settings !== undefined ? automationRoom(plugins, settings, { ...args, dir: repo }) : {}),
    roleNow: async caller => withRoleNow(await readTeam(teamPath(process.env)), caller),
    ...(stopped ? { stopped } : {}),
  }
}

/**
 * Whether the ended session of `card`, kept at `home`, may go on now with nobody having asked it to, as a tick asks for a
 * session its automation resumes: the account it goes on with, where one is picked for it, or why it may not.
 */
export async function mayGoOnByItself(home: string, card: SessionCard, handed: Handed): Promise<{ reason: string } | { account?: string }> {
  const agent = card.driver ?? DEFAULT_AGENT
  return isAgent(agent) ? mayGoOn(mayStartDeps(home, handed), card, agent) : { reason: `the session runs on ${agent}, which OpenAgent cannot start` }
}

/** A tick's hands on the real project: its records, its checks, which may run `checkMs` each, the coding agent, and a session of `agent-runner` per start. */
function projectDeps(repo: string, state: KeptState, schedule: Schedule, checkMs: number, wiring: Wiring): TickDeps {
  const { plugins, settings } = wiring
  const git = wiring.git ?? nodeGitRunner()
  const log = wiring.log ?? (() => {})
  const may = mayStartDeps(repo, wiring)
  const { now } = may
  const host = hostname()
  return {
    ...may,
    state,
    schedule,
    host,
    sweep: () => sweep(repo, { plugins, host, isAlive: isPidAlive, bootedAt: computerBooted(), now, log }),
    atStart: atStartOf(repo, fetchingAsSessionsAccount(repo, plugins, git)),
    check: (shell, lastRun, switchedOn) => checkAsSessions(plugins, schedule)(repo, shell, checkMs, lastRun, switchedOn),
    stillOn: async automation => isSwitchedOn(await readState(repo, settings), automation),
    lastStart: async automation => [await lastStart(repo, automation, schedule, host), state.starts?.[automation]].filter(isTime).sort().at(-1),
    inFlight: automation => inFlight(repo, automation, schedule, host),
    findSession: async id => findSession(await sessionHome(repo, id), id).catch(() => undefined),
    busy: async id => (await lockHolder(await sessionHome(repo, id), id, isPidAlive)) !== undefined,
    mint: () => sessionIdFrom(now().toISOString()),
    writeMarker: card => writeMarker(repo, card),
    withdrawMarker: id => withdrawMarker(repo, id),
    picked: (agent, caller) => defaultsOf(settings, agent, caller),
    startsOn: (agent, named) => startsOnOf(repo, plugins, agent, named),
    callerOf: async (login, guest) => {
      const team = await readTeam(teamPath(process.env))
      return teammateOf(team, login) ?? (guest ? guestOf(login, team.on ? ownersOf(team).map(owner => owner.login) : []) : undefined)
    },
    // A teammate's session is told whom it is for as a person's own start is: its record, its commits and its accounts are theirs.
    spawn: ({ caller, ...session }) => spawnSession(repo, { ...session, ...(caller !== undefined ? { env: callerEnv(caller) } : {}) }),
    resume: async session => spawnResume(await sessionHome(repo, session.id), session),
    log,
  }
}

/**
 * Start one session of an automation now, for a person who asked ({@link startNow}). It needs no
 * scheduler running: the session is started from here. Its check has less time than a tick gives one:
 * whoever asked waits for the answer.
 */
export async function runNow(repo: string, automation: Automation, wiring: Omit<Wiring, 'stopped'>): Promise<StartedNow> {
  return startNow(projectDeps(repo, await readState(repo, wiring.settings), await readSchedule(repo, wiring.plugins), NOW_CHECK_TIMEOUT_MS, wiring), automation)
}

/** One tick of the real project, and the state written with what it decided. */
export async function tickProject(repo: string, wiring: Wiring): Promise<TickRecord> {
  const { plugins, settings } = wiring
  const schedule = await readSchedule(repo, plugins)
  const read = await readState(repo, settings)
  // What an automation kept on this computer was given goes when it goes, and when a skill has its
  // name too: a switch left under the name would start the skill's automation unasked.
  const givenUp = namesGivenUp(read.lastTick, schedule)
  const state = givenUp.length ? await updateState(repo, settings, s => givenUp.reduce(withoutName, s), wiring.git) : read
  const decided = await tick(projectDeps(repo, state, schedule, CHECK_TIMEOUT_MS, wiring))
  let record = decided
  // A tick cut short by a stop records nothing: `stop` already removed this scheduler from the state,
  // and a write now would put the state file back after a clean-up removed it.
  if (!wiring.stopped?.()) {
    // An automation whose file went while the tick ran, removed by its person, is not on the record: what lists the record's automations would show it for another minute.
    // An automation kept on this computer that went so is given up here: off the record, the next tick would not know it had been listed.
    const there = new Set((await readSchedule(repo, plugins)).automations.map(c => c.name))
    const gone = decided.schedule.filter(c => !there.has(c.automation))
    const written = await updateState(repo, settings, s => gone.reduce<State>((state, c) => withoutListed(c.onThisComputer ? withoutName(state, c.automation) : state, c.automation), { ...withStarts(s, decided), lastTick: decided }), wiring.git)
    // What is answered and logged is the record as written.
    record = written.lastTick ?? decided
  }
  for (const line of describe(record)) wiring.log?.(line)
  return record
}

/**
 * Between the minute's ticks, the automations of the real project that may be checked more often and are
 * due again by `due`; what one of them started or resumed is a log line. The `signals` of those
 * switched on are kept running.
 */
async function glanceProject(repo: string, due: (automation: Automation) => boolean, signals: Signals, wiring: Wiring): Promise<void> {
  const { plugins, settings } = wiring
  const schedule = await readSchedule(repo, plugins)
  const state = await readState(repo, settings)
  if (wiring.stopped?.()) return
  // With no account to go as, the check says so, each minute.
  const env = async (): Promise<Record<string, string> | undefined> => {
    const given = await checkEnv(repo, plugins, schedule)
    return typeof given === 'string' || wiring.stopped?.() ? undefined : given
  }
  await signals.keep(state.on ? schedule.automations.flatMap(({ name, signal }) => (signal !== undefined && isSwitchedOn(state, name) ? [{ name, shell: signal }] : [])) : [], env)
  if (!schedule.automations.some(automation => automation.checkEvery)) return
  const decided = await glance(projectDeps(repo, state, schedule, CHECK_TIMEOUT_MS, wiring), due)
  for (const decision of decided) if (decision.session !== undefined) wiring.log?.(`[scheduler] between ticks: ${decision.automation}: ${decision.outcome}`)
}

/** Whether the project's scheduler is on and its process ended on its own, killed or crashed: a stop removes its pid from the state. */
export async function hasDied(repo: string, settings: Settings | undefined): Promise<boolean> {
  const state = await readState(repo, settings)
  return state.on && state.pid !== undefined && !isPidAlive(state.pid)
}

/** The state on, and whether another process of the scheduler ticks already. */
async function switchOn(repo: string, settings: Settings | undefined, keepAlive: boolean | undefined): Promise<{ state: State; running: boolean }> {
  const state = await updateState(repo, settings, s => ({ ...s, on: true, ...(keepAlive !== undefined ? { keepAlive } : {}) }))
  return { state, running: state.pid !== undefined && isPidAlive(state.pid) && state.pid !== process.pid }
}

/** `start --foreground`: the state on, and this process ticking until `stop`, unless another one does. */
export async function runScheduler(repo: string, handed: Handed, opts: { everyMs?: number; keepAlive?: boolean; log?: (line: string) => void } = {}): Promise<State> {
  const { state, running } = await switchOn(repo, handed.settings, opts.keepAlive)
  if (running) return state
  await loop(repo, handed, opts.everyMs ?? TICK_MS, opts.log ?? (() => {}))
  return readState(repo, handed.settings)
}

/** `start`: the state on, and the scheduler's own process ticking until `stop`, unless one does. */
export async function startScheduler(repo: string, settings: Settings | undefined, opts: { keepAlive?: boolean } = {}): Promise<State> {
  const { state, running } = await switchOn(repo, settings, opts.keepAlive)
  if (running) return state
  const logPath = join(stateDir(repo), SCHEDULER_LOG)
  mkdirSync(stateDir(repo), { recursive: true })
  const fd = openSync(logPath, 'a')
  const child = spawn(process.execPath, [SCHEDULER_BIN, 'start', '--foreground'], { cwd: repo, detached: true, stdio: ['ignore', fd, fd] })
  closeSync(fd)
  child.unref()
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  return updateState(repo, settings, s => ({ ...s, pid: child.pid!, startedAt: new Date().toISOString() }))
}

/**
 * The scheduler's process: a tick now and every interval, until SIGINT or SIGTERM. The stop waits
 * for the tick in flight, which starts nothing more and records nothing once the stop is in, and
 * for no other: one that waited behind it does not run; and it
 * clears only this process's pid from the state, writing nothing when the state names another: an
 * OpenAgent that stops stops this scheduler and the next OpenAgent starts another before this
 * tick is over, and that one's pid must stay.
 */
async function loop(repo: string, handed: Handed, everyMs: number, log: (line: string) => void): Promise<void> {
  await updateState(repo, handed.settings, s => ({ ...s, pid: process.pid, startedAt: new Date().toISOString() }))
  let stopped = false
  let inflight: Promise<unknown> = Promise.resolve()
  // One tick waits at most: a tick that outlasts the interval (a slow pull, a check at its limit)
  // must not queue the minutes it missed behind it, which a stop would then have to wait out.
  let queued = false
  const once = (): void => {
    if (queued) return
    queued = true
    inflight = inflight
      .then(() => {
        queued = false
        // The project's folder is gone, moved or deleted: nothing is left to tick for, and with its state gone no `stop` finds this process.
        if (!existsSync(repo)) return void process.kill(process.pid, 'SIGTERM')
        return stopped ? undefined : tickProject(repo, { ...handed, log, stopped: () => stopped })
      })
      .catch(err => log(`[scheduler] tick failed: ${err instanceof Error ? err.message : String(err)}`))
  }
  // Between ticks, the automations that may be checked more often, each when its own interval is over;
  // one look at a time, after the tick in flight, and none queued while one waits. An automation whose signal came is due at once.
  const glanced = new Map<string, number>()
  const signalled = new Set<string>()
  const due = (automation: Automation): boolean => {
    const at = glanced.get(automation.name)
    if (!signalled.delete(automation.name) && at !== undefined && Date.now() - at < automation.checkEvery!.ms) return false
    glanced.set(automation.name, Date.now())
    return true
  }
  let waiting = false
  const look = (): void => {
    if (waiting) return
    waiting = true
    inflight = inflight
      .then(() => {
        waiting = false
        return stopped ? undefined : glanceProject(repo, due, signals, { ...handed, log, stopped: () => stopped })
      })
      .catch(err => log(`[scheduler] look between ticks failed: ${err instanceof Error ? err.message : String(err)}`))
  }
  const signals = new Signals(repo, name => (signalled.add(name), look()), log)
  const timer = setInterval(once, everyMs)
  const glancer = setInterval(look, GLANCE_MS)
  once()
  await new Promise<void>(resolve => {
    const stop = (): void => {
      if (stopped) return
      stopped = true
      clearInterval(timer)
      clearInterval(glancer)
      signals.stop()
      resolve()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  })
  await inflight
  // Written only when the state still names this process. After `stop` it does not, and a write
  // then would only put the state file back, after a clean-up may have removed it.
  if ((await readState(repo, handed.settings)).pid === process.pid) await updateState(repo, handed.settings, s => withoutPid(s, process.pid))
}

/**
 * `stop`: the state off, and the scheduler's process asked to stop. Agents in flight run to the end.
 * With `unlessKeepAlive`, a keep-alive scheduler is left as it is and the answer says `kept`: the
 * one reader of keep-alive, meant for the line a dashboard runs when it closes.
 */
export async function stopScheduler(repo: string, settings: Settings | undefined, opts: { unlessKeepAlive?: boolean } = {}): Promise<State & { kept: boolean }> {
  const state = await readState(repo, settings)
  if (opts.unlessKeepAlive && state.keepAlive) return { ...state, kept: true }
  if (state.pid !== undefined && isPidAlive(state.pid)) {
    try {
      process.kill(state.pid, 'SIGINT')
    } catch {
      // Gone between the probe and the signal.
    }
  }
  const stopped = await updateState(repo, settings, s => {
    const { pid: _pid, startedAt: _startedAt, ...rest } = s
    return { ...rest, on: false }
  })
  return { ...stopped, kept: false }
}

/** An automation as `status` lists it: what its file says, its last session when it has one, and, for a shared automation, what git holds of its file ({@link sharedInGit}). */
export type StatusAutomation = ListedAutomation & { lastSession?: LastSession; untracked?: true; notOn?: string }

/** What `status` answers: the state, whether its process is alive, the schedule as the project's files say it now, and each coding agent's accounts on this computer by name, which an automation's sessions can be picked to start on. */
export type Status = State & { running: boolean; schedule: StatusAutomation[]; unreadable: Unlisted[]; codingAccounts: Record<AgentName, string[]> }

/**
 * `status`: the state, whether its process is alive, and the schedule read now, each automation with
 * its last session off the session records. Read from the files and the records, not off the last tick,
 * so an automation saved, changed, removed or started a moment ago is listed as it stands, also where
 * no scheduler is running. Records that cannot be read list no last session and stop nothing. Each
 * coding agent's accounts are read off their files: no account is asked anything.
 */
export async function schedulerStatus(repo: string, { plugins, settings }: Handed, git: GitRunner): Promise<Status> {
  const [state, schedule] = await Promise.all([readState(repo, settings), readSchedule(repo, plugins)])
  const last = await lastSessions(repo, schedule, hostname()).catch((): Record<string, LastSession> => ({}))
  const shared = (automation: Automation): boolean => automation.editable === true && automation.text === undefined
  // Where a session's copy starts is asked once, and only where a shared automation is listed.
  const ref = schedule.automations.some(shared) ? await startRef(repo, git) : undefined
  const automations = await Promise.all(
    schedule.automations.map(async (automation): Promise<StatusAutomation> => ({
      ...listed(automation),
      ...(last[automation.name] ? { lastSession: last[automation.name]! } : {}),
      ...(ref !== undefined && shared(automation) ? await sharedInGit(repo, automation.name, ref, git) : {}),
    })),
  )
  const codingAccounts = Object.fromEntries(AGENTS.map(agent => [agent, agentAccounts(agent).map(account => account.name)])) as Record<AgentName, string[]>
  return { ...state, running: state.pid !== undefined && isPidAlive(state.pid), schedule: automations, unreadable: schedule.unreadable, codingAccounts }
}

function describe(record: TickRecord): string[] {
  const lines = [`[scheduler] tick ${record.at}${record.note ? `: ${record.note}` : ''}`]
  for (const d of record.decisions) lines.push(`[scheduler]   ${d.automation}: ${d.outcome}`)
  return lines
}
