import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, rm } from 'node:fs/promises'
import { connect } from 'node:net'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOCAL_ADDRESS } from '@openagt/local-data/secure-address'
import { joinRunningDashboard } from '@openagt/ui/join-dashboard'
import { LAUNCHER, addLauncherLines, hasLauncher, removeLauncherLine, type Launcher } from './launcher.js'
import { linux } from './linux.js'
import { mac } from './mac.js'
import { OLD_NAME, hasOldCertificate, packagesLeft, removeOldCertificate, type OldForwarding } from './old-forwarding.js'
import type { AdminStep, InstallIO, Platform } from './platform.js'
import { asAdmin, installed, run } from './run.js'

export type { InstallIO }

export const defaultIO: InstallIO = {
  out: line => process.stdout.write(line + '\n'),
  err: line => process.stderr.write(line + '\n'),
}

/** The port OpenAgent answers on, on this computer and in the VM `@openagt/safe` makes. */
export const DASHBOARD_PORT = 4200

/** The kinds of computer OpenAgent installs on. */
const PLATFORMS: Partial<Record<NodeJS.Platform, Platform>> = { darwin: mac, linux }

/** Whether something answers on this computer's `port`. */
function taken(port: number): Promise<boolean> {
  return new Promise(resolvePromise => {
    const socket = connect(port, '127.0.0.1')
    socket.once('connect', () => (socket.destroy(), resolvePromise(true)))
    socket.once('error', () => resolvePromise(false))
  })
}

/**
 * Whether `port` is free within `ms`: a dashboard told to stop closes its runs' views first, for
 * up to ten seconds, and holds its port until it has.
 */
export async function freed(port: number, ms: number): Promise<boolean> {
  const until = Date.now() + ms
  while (await taken(port)) {
    if (Date.now() >= until) return false
    await new Promise(resolvePromise => setTimeout(resolvePromise, 250))
  }
  return true
}

/** Whether the file at the real `path` is a checkout's own, not in a package a package manager installed: no folder of it is a `node_modules`. */
export function inCheckout(path: string): boolean {
  return !path.split(sep).includes('node_modules')
}

/** Whether this command runs from a checkout of the repository, not from a package a package manager installed. */
async function fromCheckout(): Promise<boolean> {
  return inCheckout(await realpath(fileURLToPath(import.meta.url)))
}

/**
 * The dashboard the computer starts at login, and the `openagent` command runs. Run from a
 * checkout, the install takes the one beside it there. Installed by a package manager (`npx`,
 * `pnpm dlx`, `bunx`, `yarn dlx`), it installs the newest one to a folder of OpenAgent's own,
 * which no package manager empties or updates. The dashboard is no package of the install's: the
 * install is one of the dashboard's, for its `--uninstall`.
 */
export async function lastingDashboard(app: string, io: InstallIO): Promise<string> {
  if (await fromCheckout()) return fileURLToPath(new URL('../../dashboard/dist/bin.js', import.meta.url))
  io.out(`◆ installing the newest OpenAgent in ${app}`)
  await mkdir(app, { recursive: true })
  await run('npm', ['install', '--prefix', app, '--no-fund', '--no-audit', '@openagt/dashboard@latest'])
  return join(app, 'node_modules', '@openagt', 'dashboard', 'dist', 'bin.js')
}

/** The version of the dashboard whose command is `dashboard`, as its package says; none where it cannot be read. */
async function versionOf(dashboard: string): Promise<string | undefined> {
  const manifest = await readFile(join(dashboard, '..', '..', 'package.json'), 'utf8').catch(() => undefined)
  const version = manifest === undefined ? undefined : (JSON.parse(manifest) as { version?: unknown }).version
  return typeof version === 'string' ? version : undefined
}

/** Whether an OpenAgent's page answers at `url`, over plain HTTP. */
export function answersAt(url: string): Promise<boolean> {
  return fetch(url, { signal: AbortSignal.timeout(2000) }).then(
    res => res.ok,
    () => false,
  )
}

/** Whether `holds` within `ms`, asked twice a second. */
export async function until(holds: () => Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await holds()) return true
    await new Promise(resolvePromise => setTimeout(resolvePromise, 500))
  }
  return false
}

/** The variables of the install's terminal the dashboard needs at login: its `PATH`, and a moved config folder. */
export function dashboardVars(env: NodeJS.ProcessEnv): { [name: string]: string } {
  return { PATH: env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin', ...(env.XDG_CONFIG_HOME ? { XDG_CONFIG_HOME: env.XDG_CONFIG_HOME } : {}) }
}

/**
 * The node this runs on, by a path that stays: Homebrew runs it from a folder of its version
 * (`<prefix>/Cellar/node/24.9.0/bin/node`), which its next upgrade deletes; `<prefix>/opt/node` leads to the one installed.
 */
export function lastingNode(node: string = process.execPath): string {
  const kept = node.replace(/\/Cellar\/([^/]+)\/[^/]+\//, '/opt/$1/')
  return existsSync(kept) ? kept : node
}

/** `url` in the person's browser, opened by `command` and not waited for: where none opens, the address is printed. */
function openInBrowser(command: string, url: string): void {
  spawn(command, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}

/** The install's step as the administrator: the `openagent` command put in place, and what an earlier install set up for `openagent.build`, where it is `old`, taken off. */
export function adminInstall(launcher: Launcher, forwarding: OldForwarding, old: boolean): AdminStep {
  return {
    says: `Your password as the administrator, to put the \`openagent\` command in /usr/local/bin${old ? `, and to take off what an earlier install set up for ${OLD_NAME}` : ''}.`,
    script: ['set -e', ...(old ? [forwarding.removeScript] : []), addLauncherLines(launcher)].join('\n'),
  }
}

/** The uninstall's step as the administrator: the `openagent` command taken off, and what an earlier install set up for `openagent.build`, where it is `old`. */
export function adminUninstall(forwarding: OldForwarding, old: boolean): AdminStep {
  return {
    says: `Your password as the administrator, to take off the \`openagent\` command${old ? ` and what an earlier install set up for ${OLD_NAME}` : ''}.`,
    script: [...(old ? [forwarding.removeScript] : []), removeLauncherLine()].join('\n'),
  }
}

/**
 * `npx @openagt/install`: the dashboard starts at login, at {@link LOCAL_ADDRESS}. Asks for the
 * person's password as the administrator, to put the `openagent` command on the PATH. Run again,
 * it does the same, and takes off what an earlier install set up for `openagent.build`.
 */
export async function install(io: InstallIO = defaultIO, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const platform = PLATFORMS[process.platform]
  if (!platform) {
    io.err('For now OpenAgent installs on a Mac or on Linux only. On this computer, run `npx @openagt/dashboard`.')
    return 1
  }
  const unable = await platform.unable(env)
  if (unable) {
    io.err(unable)
    return 1
  }
  if (!(await fromCheckout()) && !(await installed('npm', env.PATH))) {
    io.err('OpenAgent installs its dashboard with npm, and this computer has no `npm`. Install npm (it comes with Node.js), then run this again.')
    return 1
  }
  // One installed already stops first, and is waited for, so what holds the port below is someone else's.
  const stopped = await platform.stopDashboard(env)
  if (!(await freed(DASHBOARD_PORT, stopped ? 15_000 : 0))) {
    const running = await joinRunningDashboard(DASHBOARD_PORT, undefined, env)
    io.err(
      running.joined
        ? `A dashboard runs on port ${DASHBOARD_PORT} already. Stop it (Ctrl+C in its terminal), then run this again.`
        : `Port ${DASHBOARD_PORT} is taken by another program. Stop it, then run this again.`,
    )
    return 1
  }
  let administered = false
  try {
    const dashboard = await lastingDashboard(platform.appDir(env), io)
    const { forwarding } = platform
    await asAdmin(adminInstall({ node: lastingNode(), dashboard }, forwarding, await forwarding.inPlace()), io)
    administered = true
    // Before the dashboard starts, which answers the address of a certificate it finds.
    await removeOldCertificate(forwarding, io, env)

    const output = await platform.startDashboard({ node: lastingNode(), dashboard, vars: dashboardVars(env) }, env)
    if (!(await until(() => answersAt(`http://127.0.0.1:${DASHBOARD_PORT}/`), 30_000))) {
      io.err(`The dashboard does not answer at ${LOCAL_ADDRESS} yet. What it says is in ${output}.`)
      return 1
    }
    const version = await versionOf(dashboard)
    io.out(`◆ OpenAgent${version ? ` v${version}` : ''} is installed: ${LOCAL_ADDRESS}`)
    io.out(`  It starts when you log in, and \`openagent\` (${LAUNCHER}) runs it in a terminal. \`openagent --uninstall\` takes it off again.`)
    openInBrowser(platform.openCommand, LOCAL_ADDRESS)
    return 0
  } catch (err) {
    io.err(`OpenAgent could not be installed: ${err instanceof Error ? err.message : String(err)}`)
    if (administered) io.err('  `openagent --uninstall` takes off what was put on this computer so far.')
    return 1
  }
}

/**
 * `openagent --uninstall`: everything {@link install} put on this computer, taken off. Each part
 * is taken off even when another fails, but for OpenAgent's folders: while the administrator's
 * step is not done, they stay, the dashboard the `openagent` command runs among them.
 */
export async function uninstall(io: InstallIO = defaultIO, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const platform = PLATFORMS[process.platform]
  if (!platform) {
    io.err('OpenAgent installs on a Mac or on Linux only, so there is nothing to take off here.')
    return 1
  }
  // Nothing of an install here: no password is asked for, and nothing is touched.
  const old = await platform.forwarding.inPlace()
  const asks = old || (await hasLauncher())
  if (!asks && !platform.dashboardInstalled(env) && !(await hasOldCertificate(env)) && !platform.folders(env).some(folder => existsSync(folder))) {
    io.out('◆ OpenAgent is not installed on this computer: there is nothing to take off.')
    return 0
  }
  const left = await packagesLeft(platform.appDir(env))
  await platform.removeDashboard(env)
  await removeOldCertificate(platform.forwarding, io, env)
  const admin =
    !asks ||
    (await asAdmin(adminUninstall(platform.forwarding, old), io).then(
      () => true,
      () => false,
    ))
  if (!admin) {
    // OpenAgent's folders stay, the dashboard the command runs among them, so the command can run again.
    io.err(`The \`openagent\` command${old ? ` and what points ${OLD_NAME} at this computer are` : ' is'} still there: run \`openagent --uninstall\` again to take ${old ? 'them' : 'it'} off.`)
    return 1
  }
  for (const folder of platform.folders(env)) await rm(folder, { recursive: true, force: true })
  io.out('◆ OpenAgent is off this computer. Your projects and their agents’ records are left as they were.')
  if (left) io.out(`  ${left}`)
  return 0
}
