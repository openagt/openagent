import { readTeam, teamPath } from '@openagt/team'
import { launchedOf, updateSourceOf } from './install.js'
import { short } from './source.js'
import { updater as updaterOf, type OpenAgentUpdate, type Updater, type UpdateStep } from './updater.js'
import { openagentPackage, packageAt, type OpenAgentPackage } from '../version.js'

/**
 * `openagent --update` (#2452): OpenAgent's update, as Settings' Update now does it, from GitHub
 * main (or the branch its owner picked) for a git checkout or npm's releases for an install from
 * npm. The dashboard running on the port does it, saying each step, and starts again into the
 * update; with none running, this command makes it ready, and the next start runs it.
 */

export interface UpdateCommandOptions {
  port: number
  out: (line: string) => void
  err: (line: string) => void
  env?: NodeJS.ProcessEnv
  /** How often the dashboard's update is read while it goes. */
  everyMs?: number
  /** How long the dashboard may take to answer again once it started again; {@link BACK_MS} when unsaid. */
  backMs?: number
  /** The update this command runs itself when no dashboard answers; the install's own when unsaid. */
  updater?: () => Promise<Updater>
}

/** How long a dashboard that starts again into its build may take to answer again. */
const BACK_MS = 3 * 60_000

export async function runUpdateCommand(opts: UpdateCommandOptions): Promise<number> {
  const own = openagentPackage(opts.env)
  if (!own) {
    opts.err('Could not update OpenAgent: its package was not found on this computer.')
    return 1
  }
  const dashboard = await runningDashboard(opts.port, opts.env)
  if (dashboard) return followDashboard(dashboard, opts)
  opts.out(`◆ No dashboard is running on port ${opts.port}. Updating OpenAgent…`)
  const updater = await (opts.updater ?? (() => ownUpdater(own, opts.out)))()
  return said(await updater.update(), await updater.read(), opts, false)
}

/** The update of what OpenAgent is installed as, from what its launcher runs now. */
async function ownUpdater(own: OpenAgentPackage, log: (line: string) => void): Promise<Updater> {
  const { home, folder } = launchedOf(own)
  return updaterOf({ source: updateSourceOf(packageAt(await folder(home)) ?? own, home), log })
}

/** What an OpenAgent's updates follow: how it is installed, and a checkout's branch. */
type Followed = Pick<OpenAgentUpdate, 'from' | 'branch'>

/** The step an update ended on, said: 0 when it went well. */
function said(state: UpdateStep, followed: Followed, opts: Pick<UpdateCommandOptions, 'out' | 'err'>, running: boolean): number {
  const checkout = followed.from === 'checkout'
  const ready = checkout ? 'Built' : 'Installed'
  const branch = followed.branch ?? 'main'
  switch (state.step) {
    case 'current':
      opts.out(!checkout ? '◆ Up to date: OpenAgent runs the latest release.' : branch === 'main' ? "◆ Up to date: OpenAgent runs GitHub's main." : `◆ Up to date: OpenAgent runs the branch ${branch} of GitHub.`)
      return 0
    case 'restarting':
      opts.out(`◆ ${ready} ${short(state.to)}. OpenAgent is restarting. Sessions keep working meanwhile.`)
      return 0
    case 'built':
      opts.out(`◆ ${ready} ${short(state.to)}. ${running ? 'Restart the dashboard to use it.' : 'OpenAgent uses it the next time it starts.'}`)
      return 0
    case 'available':
      opts.err(`✗ ${short(state.to)} is out, but this checkout has commits of its own, so OpenAgent does not update it. Merge the new version into it and build it, then restart OpenAgent.`)
      return 1
    case 'failed':
      opts.err(`✗ ${state.error}${state.log ? `\n${state.log}` : ''}${state.logFile ? `\n  The whole log: ${state.logFile}` : ''}\n  OpenAgent stays on its current version.`)
      return 1
    default:
      return 1
  }
}

/** Ask the dashboard to update, and say its steps until it settles. */
async function followDashboard(dashboard: Dashboard, opts: UpdateCommandOptions): Promise<number> {
  const followed = dashboard.followed
  let state = (await dashboard.call<UpdateStep | null>('startOpenAgentUpdate')) ?? undefined
  if (state === undefined || followed === undefined) {
    opts.err(`Could not update the OpenAgent on port ${opts.port}: its package was not found.`)
    return 1
  }
  let told = ''
  for (;;) {
    if (state.step === 'building' && told !== state.to) {
      told = state.to
      opts.out(followed.from === 'checkout' ? `◆ Installing and building ${short(state.to)}…` : `◆ Installing ${state.to}…`)
    }
    if (state.step === 'restarting') {
      said(state, followed, opts, true)
      return backOn(dashboard, state.to, opts)
    }
    if (state.step !== 'checking' && state.step !== 'building' && state.step !== 'idle') return said(state, followed, opts, true)
    await pause(opts)
    const read = await dashboard.call<OpenAgentUpdate | null>('onOpenAgentUpdate').catch(() => undefined)
    // Gone between two looks, or a new one that never updated: it started again into what it built.
    if (!read || read.state.step === 'idle') return backOn(dashboard, told || undefined, opts)
    state = read.state
  }
}

/** Wait for the dashboard to answer again once it started again, and say what it runs: `to`, when that is known. */
async function backOn(dashboard: Dashboard, to: string | undefined, opts: UpdateCommandOptions): Promise<number> {
  const deadline = Date.now() + (opts.backMs ?? BACK_MS)
  while (Date.now() < deadline) {
    await pause(opts)
    const read = await dashboard.call<OpenAgentUpdate | null>('onOpenAgentUpdate').catch(() => undefined)
    // The one that is stopping still answers a moment, as restarting.
    if (!read || read.state.step === 'restarting') continue
    if (to !== undefined && read.running !== to) {
      opts.err(`✗ OpenAgent restarted, but still runs ${short(read.running)} instead of ${short(to)}. Check its log.`)
      return 1
    }
    opts.out(`◆ OpenAgent is back, on ${short(read.running)}.`)
    return 0
  }
  opts.err(`✗ OpenAgent did not come back on port ${opts.port} within ${Math.round((opts.backMs ?? BACK_MS) / 60_000)} minutes. Check its log.`)
  return 1
}

function pause(opts: Pick<UpdateCommandOptions, 'everyMs'>): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, opts.everyMs ?? 1000))
}

interface Dashboard {
  call<T>(name: string): Promise<T>
  /** What its updates follow; none when it runs with no package. */
  followed: Followed | undefined
}

/** The OpenAgent dashboard on `port` of this computer, called as `openagent` calls it (`join-dashboard.ts`); none when nothing answers there. */
async function runningDashboard(port: number, env: NodeJS.ProcessEnv = process.env): Promise<Dashboard | undefined> {
  const team = await readTeam(teamPath(env)).catch(() => undefined)
  const key = team?.on ? team.localKey : undefined
  const call = async <T>(name: string): Promise<T> => {
    const res = await fetch(`http://127.0.0.1:${port}/_rpc/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: '[]',
      signal: AbortSignal.timeout(10_000),
    })
    const body = (await res.json()) as { ret?: T; error?: string }
    if (!res.ok) throw new Error(body.error ?? `the dashboard answered ${res.status}`)
    return body.ret as T
  }
  return call<OpenAgentUpdate | null>('onOpenAgentUpdate').then(
    read => ({ call, followed: read ? { from: read.from, ...(read.branch !== undefined ? { branch: read.branch } : {}) } : undefined }),
    () => undefined,
  )
}
