import { readTeam, teamPath } from '@openagt/hooks'
import { checkoutOf, runningFolder } from './checkout.js'
import { checkoutUpdater, short, type CheckoutUpdate, type CheckoutUpdater, type UpdateStep } from './updater.js'
import { updateCommand } from '../cli/update-check.js'
import { openagentPackage } from '../version.js'

/**
 * `openagent --update` (#2452): the update of an OpenAgent run from a git checkout, as Settings'
 * Update now does it. The dashboard running on the port does it, saying each step, and starts
 * again into the new build; with none running, this command builds, and the next start runs it. An
 * install from npm is updated by its installer, which this says.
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
  /** The update this command runs itself when no dashboard answers; the checkout's own when unsaid. */
  updater?: (home: string) => Promise<CheckoutUpdater>
}

/** How long a dashboard that starts again into its build may take to answer again. */
const BACK_MS = 3 * 60_000

export async function runUpdateCommand(opts: UpdateCommandOptions): Promise<number> {
  const own = openagentPackage(opts.env)
  const home = own ? checkoutOf(own.dir) : undefined
  if (!own || home === undefined) {
    opts.err(`This OpenAgent is no git checkout${own ? `: it is installed from npm. Update it with: ${updateCommand(own)}` : '.'}`)
    return 1
  }
  const dashboard = await runningDashboard(opts.port, opts.env)
  if (dashboard) return followDashboard(dashboard, opts)
  opts.out(`◆ No dashboard answers on port ${opts.port}: building here.`)
  const updater = await (opts.updater ?? (async (checkout: string) => checkoutUpdater({ home: checkout, running: await runningFolder(checkout), log: opts.out })))(home)
  return said(await updater.update(), opts, false)
}

/** The step an update ended on, said: 0 when it went well. */
function said(state: UpdateStep, opts: Pick<UpdateCommandOptions, 'out' | 'err'>, running: boolean): number {
  switch (state.step) {
    case 'current':
      opts.out("◆ Up to date: OpenAgent runs origin's main.")
      return 0
    case 'restarting':
      opts.out(`◆ Built ${short(state.commit)}. OpenAgent starts again into it: the sessions working now pause, and go on by themselves once it is back.`)
      return 0
    case 'built':
      opts.out(`◆ Built ${short(state.commit)}. ${running ? 'This dashboard was not started by its launcher: start it again to run it.' : 'The next start of OpenAgent runs it.'}`)
      return 0
    case 'failed':
      opts.err(`✗ ${state.error}${state.log ? `\n${state.log}` : ''}${state.logFile ? `\n  The whole log: ${state.logFile}` : ''}\n  OpenAgent goes on as it was.`)
      return 1
    default:
      return 1
  }
}

/** Ask the dashboard to update, and say its steps until it settles. */
async function followDashboard(dashboard: Dashboard, opts: UpdateCommandOptions): Promise<number> {
  let state = (await dashboard.call<UpdateStep | null>('startCheckoutUpdate')) ?? undefined
  if (state === undefined) {
    opts.err(`The OpenAgent on port ${opts.port} is no git checkout: it cannot be updated this way.`)
    return 1
  }
  let told = ''
  for (;;) {
    if (state.step === 'building' && told !== state.commit) {
      told = state.commit
      opts.out(`◆ Installing and building ${short(state.commit)}…`)
    }
    if (state.step === 'restarting') {
      said(state, opts, true)
      return backOn(dashboard, state.commit, opts)
    }
    if (state.step !== 'checking' && state.step !== 'building' && state.step !== 'idle') return said(state, opts, true)
    await pause(opts)
    const read = await dashboard.call<CheckoutUpdate | null>('onCheckoutUpdate').catch(() => undefined)
    // Gone between two looks, or a new one that never updated: it started again into what it built.
    if (!read || read.state.step === 'idle') return backOn(dashboard, told || undefined, opts)
    state = read.state
  }
}

/** Wait for the dashboard to answer again once it started again, and say the commit it runs: `commit`, when that is known. */
async function backOn(dashboard: Dashboard, commit: string | undefined, opts: UpdateCommandOptions): Promise<number> {
  const deadline = Date.now() + (opts.backMs ?? BACK_MS)
  while (Date.now() < deadline) {
    await pause(opts)
    const read = await dashboard.call<CheckoutUpdate | null>('onCheckoutUpdate').catch(() => undefined)
    // The one that is stopping still answers a moment, as restarting.
    if (!read || read.state.step === 'restarting') continue
    if (commit !== undefined && read.commit !== commit) {
      opts.err(`✗ OpenAgent is back on ${short(read.commit)}, not ${short(commit)}: its log says why.`)
      return 1
    }
    opts.out(`◆ OpenAgent is back, on ${short(read.commit)}.`)
    return 0
  }
  opts.err(`✗ OpenAgent did not answer again on port ${opts.port} within ${Math.round((opts.backMs ?? BACK_MS) / 60_000)} minutes: its log says why.`)
  return 1
}

function pause(opts: Pick<UpdateCommandOptions, 'everyMs'>): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, opts.everyMs ?? 1000))
}

interface Dashboard {
  call<T>(name: string): Promise<T>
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
  return call('onCheckoutUpdate').then(
    () => ({ call }),
    () => undefined,
  )
}
