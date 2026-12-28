import { withLocalBin } from './local-bin.js'
import { refreshLoginShellPath } from './shell-path.js'
import { startDashboard, type Dashboard } from './dashboard/server.js'
import { createProjectRuntime } from './daemon-runtime.js'
import { projectStateReader } from './project-state.js'
import { resolveDashboardBundle } from './dashboard/bundle.js'
import { readySessionsHome } from './sessions-home.js'
import { distributionHooks, listedProjects, localHostOf } from './distribution-hooks.js'
import { readCallersWith, teamPath, type Hooks, type ProjectRef, type RunHost, sessionsHome } from '@openagt/hooks'
import type { UpdatedCommits } from '@openagt/agent-driver'
import { readSecureAddress, SECURE_PORT, type SecureAddress } from '@openagt/hooks/secure-address'
import type { StartedProject } from './dashboard/types.js'
import { pageCallers, teamGate } from './team/team-gate.js'
import { readAhead } from './dashboard-rpc/read-ahead.js'
import { teamPreferencesStore } from './team/preferences.js'
import { currentCaller } from './team/caller.js'
import { teamStore } from './team/team-file.js'
import { githubSignIn } from './team/github-sign-in.js'
import { openagentPackage } from './version.js'
import { watchUpdates } from './update/auto-update.js'
import { updateSourceOf } from './update/install.js'
import type { UpdateSource } from './update/source.js'
import { updater, type Updater } from './update/updater.js'
import { LAUNCHER_ENV } from './update/launcher.js'

/**
 * The dashboard process (#302). It is a pure projection of files: a run's tool keeps the run's
 * card and diary in the run's checkout, and the dashboard *tails* them, pushing each new line to
 * connected browsers. No run<->dashboard IPC: the files are the seam. The daemon runs no agent:
 * a Start, and what a person says to a run, go to this computer's host (`run.host`, #2394), which
 * starts the run's own process, and reaches it through its inbox file, or resumes it once it has ended.
 *
 * It runs in the foreground and only in the foreground: Ctrl-C closes the dashboard. A run is
 * not the daemon's process, so it goes on to its end. There is no detached mode, so there is no
 * liveness record, no machine-global state file, and no second process to find, reuse or stop.
 *
 * Its own `cwd` is just the home project it streams by default.
 */

/** The default dashboard port the daemon binds. */
export const DEFAULT_DAEMON_PORT = 4200

/** Where the dashboard came up, reported to {@link RunDaemonOptions.onListening}. */
export interface DaemonState {
  /** The daemon process id. */
  pid: number
  /** The port the dashboard is bound to. */
  port: number
  /** The URL to open: the secure address's when it is answered, else the plain one. */
  url: string
  /** ISO timestamp the daemon started. */
  startedAt: string
}

/** Options for {@link runDaemon}. */
export interface RunDaemonOptions {
  /** Port to bind. Default {@link DEFAULT_DAEMON_PORT}; pass `0` for an ephemeral port. */
  port?: number
  /** Shut the daemon down when this aborts (in addition to SIGINT/SIGTERM). For tests. */
  signal?: AbortSignal
  /** Env the registry is read from. Default `process.env`; injectable for tests. */
  env?: NodeJS.ProcessEnv
  /** Called once the server has bound, before it blocks. The only way a caller learns the port. */
  onListening?: (state: DaemonState) => void
  /**
   * The folder `openagent` was typed in, made a project once the dashboard listens (`folderGiven`,
   * the projects module's): the repository it is in, added as Add project adds one. One already
   * on the list, or inside one that is, is left as it is. The dashboard adds no folder by itself:
   * this is the caller's.
   */
  project?: string
  /** Called once {@link project} was asked about: its id, which always opens its page, the address the page shows, and whether it was added now; none for a folder that is no project, outside any repository. */
  onProject?: (project: StartedProject | undefined) => void
  /** How long the teardown after Ctrl+C may take; default {@link SHUTDOWN_DEADLINE_MS}, {@link RESTART_DEADLINE_MS} before a restart. For tests. */
  shutdownDeadlineMs?: number
  /** The modules the dashboard runs, loaded; its distribution's when unsaid (`distribution-hooks.ts`). For tests. */
  hooks?: Hooks
  /** Where OpenAgent's updates come from; what it is installed as says when unsaid (`update/install.ts`). The demo's are scripted. */
  updates?: UpdateSource
}

/** How long the teardown after Ctrl+C may take before the daemon ends without what is still running. */
const SHUTDOWN_DEADLINE_MS = 10_000

/** How long the teardown before a restart may take: the runs pause meanwhile, within a service's stop timeout (90 s by default). */
const RESTART_DEADLINE_MS = 75_000

/** How the daemon ended: stopped, or to be started again by its launcher into a new build (`update/launcher.ts`). */
export type DaemonEnd = 'stopped' | 'restart'

/**
 * The daemon body, run in the foreground by bare `openagent`. Serves the built dashboard bundle
 * (#405/#426): the SPA reads each run's files over an event stream, so the daemon just serves
 * the files and runs the project's hooks. Resolves on SIGINT/SIGTERM after tearing the dashboard
 * down, or once an update built what it starts again into.
 */
export async function runDaemon(cwd: string, opts: RunDaemonOptions = {}): Promise<DaemonEnd> {
  const port = opts.port ?? DEFAULT_DAEMON_PORT
  const env = opts.env ?? process.env
  // What a press installs is found at once, by the checks and by every run started from here.
  withLocalBin(process.env)
  // On a machine shared by a team, a pick kept per person is the request's caller's (team/caller.ts).
  readCallersWith(currentCaller)
  // What the person's terminal runs is found by the checks and by every run started from here: the
  // service's own PATH is the one its install's terminal had.
  await refreshLoginShellPath()
  // Everything the dashboard drives per project (a run's start, project install) lives in the
  // runtime, so this body stays about the daemon's own lifecycle.
  // A run starts on this computer's host, the distribution's (#2394), which names it as it starts.
  const hooks = opts.hooks ?? (await distributionHooks(env))
  const host = await localHostOf(hooks)
  // The hosts beside it, of the modules on in a project (a CI runner): a run may be picked to run on one.
  const otherHosts = async (project?: ProjectRef): Promise<RunHost[]> => (await hooks.hosts(project)).filter(other => other.id !== host.id)
  // The folder `openagent` was typed in is made a project by the modules (`app.lifecycle`): the projects module's.
  const runtime = createProjectRuntime({ cwd, env, host, otherHosts, folderGiven: folder => hooks.folderGiven(folder) })
  // The daemon serves the built dashboard bundle (#405/#426): the SPA reads each run's files over
  // `GET /_rpc/events`, so there is no in-process event stream to feed here. The runtime's RPCs reach the browser through the
  // dashboard context the mount is wired with. A missing bundle (a broken install) surfaces as a
  // 503 from the server.
  const clientBundleDir = await resolveDashboardBundle()
  // A secure address that cannot be read is said, and the dashboard comes up on its plain one.
  const secure = await readSecureAddress(env).catch((err: unknown): SecureAddress | undefined => {
    console.log(`[openagent] the secure address could not be read (${err instanceof Error ? err.message : String(err)})`)
    return undefined
  })
  // OpenAgent updates itself (#2452), from GitHub main or npm's releases as it is installed, and its launcher starts it again into the update.
  const restart = new AbortController()
  const openAgentUpdate = updaterOf(env, opts.updates, () => restart.abort())
  const team = teamStore(teamPath(env))
  const dashboard: Dashboard = await startDashboard({
    port,
    context: {
      startAgent: runtime.onStart,
      startedIn: runtime.onStartedIn,
      host,
      otherHosts,
      // Each person's own, on a machine shared by a team (team/preferences.ts).
      preferences: teamPreferencesStore(env),
      openAgentUpdate,
      // What a project's page and row say of it beside its runs: the modules on in it say what needs setting up.
      projectState: projectStateReader({ hooks: async () => hooks }),
    },
    screen: runtime.screenOf,
    // Team mode (a machine shared by a team): off until its owner turns it on in Settings › Team.
    team: teamGate(team, githubSignIn()),
    // What the modules on answer on the dashboard's address (`app.route`): a host's bridge, say.
    routes: () => hooks.routes(),
    ...(clientBundleDir ? { clientBundleDir } : {}),
    ...(secure ? { secure: { ...secure, port: SECURE_PORT } } : {}),
  }).catch(async (err: unknown) => {
    // The port is taken (another dashboard runs there, say).
    throw err
  })

  try {
    const actualPort = Number(new URL(dashboard.url).port) || port
    opts.onListening?.({ pid: process.pid, port: actualPort, url: dashboard.secureUrl ?? dashboard.url, startedAt: new Date().toISOString() })
  } catch (err) {
    // Startup failed after the port was bound. Tear the server down, or it keeps the event loop
    // alive: a zombie process squatting the port.
    await dashboard.close()
    throw err
  }

  // What a page asks first is read now, for each person who may open one: the first page after a
  // start, and so after every update, finds it read (`read-ahead.ts`). Not waited for.
  void pageCallers(team).then(readAhead, () => undefined)

  // The folder the caller named comes first, so its page opens before the modules start their
  // work: adding it tells the modules on in it (`projectAdded`).
  if (opts.project !== undefined) {
    const started = await runtime.onStartedIn(opts.project)
    if (started === undefined || started.ok) opts.onProject?.(started && { id: started.id, path: started.path, added: started.added, address: started.address })
    else {
      console.log(`[openagent] could not add ${opts.project}: ${started.error}`)
      opts.onProject?.(undefined)
    }
  }
  // The sessions with no project: their home made, before the modules start their work there.
  await readySessionsHome(sessionsHome(env))

  // The modules' own work (`app.lifecycle`), once the dashboard listens, so it never delays the
  // URL: the projects' schedulers. Each module on starts it, told where OpenAgent answers, and a
  // plugin kept per computer starts and stops with its switch from then on.
  const lifecycle = new AbortController()
  await hooks.started({ signal: lifecycle.signal, url: dashboard.url })
  // It looks for its updates by itself, and with its owner's switch on, updates itself.
  // An automatic update waits while a session works on this computer: starting again would end what it runs (#3095).
  if (openAgentUpdate) watchUpdates(openAgentUpdate, hooks.settings, lifecycle.signal, { atWork: () => sessionAtWork(host, env), log: line => console.log(line) })

  const ended = await waitForShutdown(opts.signal, restart.signal)
  // Stopped to start again, the runs at work pause where they can go on, and go on once it is back (#2452): after an
  // update, and on a SIGTERM, a service's stop, which would end them otherwise. Ctrl+C leaves them at work, as their
  // processes outlive the dashboard's.
  const restarting = ended === 'update' || ended === 'terminate'

  await stopWithin(opts.shutdownDeadlineMs ?? (restarting ? RESTART_DEADLINE_MS : SHUTDOWN_DEADLINE_MS), async step => {
    // Before a restart the dashboard goes first: nobody says anything to a run while it pauses.
    if (restarting) {
      step('the dashboard')
      await dashboard.close()
    }
    step(restarting ? "the modules' own work, the runs pausing" : "the modules' own work")
    lifecycle.abort()
    await hooks.stopping({ restart: restarting, ...(ended === 'update' ? { updated: await updatedCommits(openAgentUpdate) } : {}) })
    if (restarting) return
    // The dashboard goes first after it: the port is free again, and an open tab sees the
    // dashboard is gone, while what is left stops behind it.
    step('the dashboard')
    await dashboard.close()
  })
  return ended === 'update' ? 'restart' : 'stopped'
}

/** Whether a run works on `host`, this computer's: in one of the projects on its list, or with no project. A restart would pause it. */
async function sessionAtWork(host: RunHost, env: NodeJS.ProcessEnv): Promise<boolean> {
  for (const project of [undefined, ...(await listedProjects(env))]) {
    if ((await host.list(project)).some(run => run.status === 'working' && !run.gone)) return true
  }
  return false
}

/**
 * The update of this OpenAgent, from where `updates` come, or from what it is installed as; none
 * when it runs with no distribution. Only one its launcher started can start again into it.
 */
function updaterOf(env: NodeJS.ProcessEnv, updates: UpdateSource | undefined, restart: () => void): Updater | null {
  const home = env[LAUNCHER_ENV]
  const own = openagentPackage(env)
  const source = updates ?? (own ? updateSourceOf(own, home, env) : undefined)
  if (source === undefined) return null
  return updater({ source, ...(home !== undefined ? { restart } : {}), log: line => console.log(line) })
}

/** The commits (or versions) an update starts again from and to, as far as its updater knows them: the runs it pauses say them. */
async function updatedCommits(update: Updater | null): Promise<UpdatedCommits> {
  const read = await update?.read().catch(() => undefined)
  if (read === undefined) return {}
  return { from: read.running, ...(read.state.step === 'restarting' ? { to: read.state.to } : {}) }
}

/**
 * Run the teardown, giving up on what is left of it once `deadlineMs` has passed: one Ctrl+C
 * stops the dashboard (#2141). The teardown names each step as it starts it, so a step that hangs
 * is logged by its name and left behind, and a second Ctrl+C meanwhile stops at once.
 */
async function stopWithin(deadlineMs: number, teardown: (step: (name: string) => void) => Promise<void>): Promise<void> {
  const hurry = (): void => {
    console.log('[openagent] stopping now')
    process.exit(130)
  }
  process.on('SIGINT', hurry)
  process.on('SIGTERM', hurry)
  let step = 'starting to stop'
  let deadline: NodeJS.Timeout | undefined
  const late = new Promise<void>(resolvePromise => {
    deadline = setTimeout(() => {
      console.log(`[openagent] stopped without waiting for ${step}: stopping took longer than ${deadlineMs / 1000} s`)
      resolvePromise()
    }, deadlineMs).unref()
  })
  try {
    await Promise.race([teardown(name => void (step = name)), late])
  } finally {
    clearTimeout(deadline)
    process.off('SIGINT', hurry)
    process.off('SIGTERM', hurry)
  }
}

/** Why the daemon stops: Ctrl+C, a SIGTERM (a service's stop), the caller's signal, or an update that built what it starts again into. */
type Shutdown = 'interrupt' | 'terminate' | 'signal' | 'update'

/** Resolve on SIGINT/SIGTERM, when the optional abort signal fires, or when an update asks to start again, with which. */
function waitForShutdown(signal: AbortSignal | undefined, update: AbortSignal): Promise<Shutdown> {
  return new Promise(resolvePromise => {
    if (signal?.aborted) return resolvePromise('signal')
    const interrupt = (): void => done('interrupt')
    const terminate = (): void => done('terminate')
    const aborted = (): void => done('signal')
    const updated = (): void => done('update')
    function done(why: Shutdown): void {
      process.off('SIGINT', interrupt)
      process.off('SIGTERM', terminate)
      signal?.removeEventListener('abort', aborted)
      update.removeEventListener('abort', updated)
      resolvePromise(why)
    }
    process.once('SIGINT', interrupt)
    process.once('SIGTERM', terminate)
    signal?.addEventListener('abort', aborted, { once: true })
    update.addEventListener('abort', updated, { once: true })
  })
}
