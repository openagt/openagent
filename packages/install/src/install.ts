import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:https'
import { connect } from 'node:net'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { joinRunningDashboard } from '@openagt/ui/join-dashboard'
import { readSecurity } from '@openagt/hooks'
import { CERTIFICATE_FILE, KEY_FILE, readSecureAddress, secureAddressDir } from '@openagt/hooks/secure-address'
import { ADDRESS, CERTIFICATE_CONFIG, CERTIFICATE_DAYS, DASHBOARD_PORT, LOOPBACK_ADDRESS } from './address.js'
import { LAUNCHER } from './launcher.js'
import { linux } from './linux.js'
import { mac } from './mac.js'
import type { InstallIO, Platform } from './platform.js'
import { asAdmin, installed, run } from './run.js'

export type { InstallIO }

export const defaultIO: InstallIO = {
  out: line => process.stdout.write(line + '\n'),
  err: line => process.stderr.write(line + '\n'),
}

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

/** The certificate for {@link ADDRESS}, and whether this run made it: one is made on this computer when there is none for it. */
async function ensureCertificate(env: NodeJS.ProcessEnv): Promise<{ cert: string; made: boolean }> {
  const kept = await readSecureAddress(env).catch(() => undefined)
  if (kept?.name === ADDRESS) return { cert: kept.cert, made: false }
  const dir = secureAddressDir(env)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const config = join(dir, 'openssl.cnf')
  await writeFile(config, CERTIFICATE_CONFIG)
  await run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, KEY_FILE), '-out', join(dir, CERTIFICATE_FILE), '-days', String(CERTIFICATE_DAYS), '-config', config, '-extensions', 'ext'])
  await rm(config)
  return { cert: await readFile(join(dir, CERTIFICATE_FILE), 'utf8'), made: true }
}

/** Whether the secure address answers with the dashboard, as a browser reaches it. */
function answers(cert: string): Promise<boolean> {
  return new Promise(resolvePromise => {
    const req = request({ host: LOOPBACK_ADDRESS, port: 443, path: '/', servername: ADDRESS, ca: cert, headers: { host: ADDRESS }, timeout: 2000 }, res => {
      res.resume()
      resolvePromise(res.statusCode === 200)
    })
    req.on('error', () => resolvePromise(false))
    req.on('timeout', () => req.destroy())
    req.end()
  })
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

/** `url` in the person's browser, opened by `command` and not waited for: where none opens, the address is printed. */
function openInBrowser(command: string, url: string): void {
  spawn(command, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}

/**
 * `npx @openagt/install`: the dashboard starts at login, at `https://openagent.build`. Asks for
 * the person's password as the administrator, to point the name at this computer and its port 443
 * at the dashboard; on a Mac also macOS's own window, to trust the certificate made here. Run
 * again, it does the same and asks for the password again, but not for what is already in place.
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
  let madeCertificate = false
  try {
    const dashboard = await lastingDashboard(platform.appDir(env), io)
    await platform.prepare(io, env)
    const { cert, made } = await ensureCertificate(env)
    madeCertificate = made
    const certFile = join(secureAddressDir(env), CERTIFICATE_FILE)
    await asAdmin(platform.adminInstall(certFile, { node: process.execPath, dashboard }), io)
    administered = true
    await platform.trust(certFile, io, env)

    const output = await platform.startDashboard({ node: process.execPath, dashboard, vars: dashboardVars(env) }, env)
    if (!(await until(() => answers(cert), 30_000))) {
      io.err(`The dashboard does not answer at https://${ADDRESS} yet. What it says is in ${output}.`)
      return 1
    }
    const version = await versionOf(dashboard)
    io.out(`◆ OpenAgent${version ? ` v${version}` : ''} is installed: https://${ADDRESS}`)
    io.out(`  It starts when you log in, and \`openagent\` (${LAUNCHER}) runs it in a terminal. \`openagent --uninstall\` takes it off again.`)
    openInBrowser(platform.openCommand, `https://${ADDRESS}`)
    return 0
  } catch (err) {
    io.err(`OpenAgent could not be installed: ${err instanceof Error ? err.message : String(err)}`)
    if (administered) io.err('  `openagent --uninstall` takes off what was put on this computer so far.')
    // Every dashboard started here announces the address of a certificate it finds, which this computer answers only after the password step.
    else if (madeCertificate) await rm(secureAddressDir(env), { recursive: true, force: true })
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
  const { vm } = readSecurity(env)
  if (vm === 'on' || vm === 'off') {
    io.err('This computer has a VM with OpenAgent and your agents\' work in it, which `openagent` alone starts and deletes. Delete it first: `openagent vm delete`. Then run this again.')
    return 1
  }
  const dir = secureAddressDir(env)
  // Nothing of an install here: no password is asked for, and nothing is touched.
  const asks = await platform.adminInstalled()
  if (!asks && !platform.dashboardInstalled(env) && !existsSync(dir) && !platform.folders(env).some(folder => existsSync(folder))) {
    io.out('◆ OpenAgent is not installed on this computer: there is nothing to take off.')
    return 0
  }
  const left = await platform.leftBehind(env)
  await platform.removeDashboard(env)
  await platform.untrust(join(dir, CERTIFICATE_FILE), io, env)
  const admin =
    !asks ||
    (await asAdmin(platform.adminUninstall(), io).then(
      () => true,
      () => false,
    ))
  if (!admin) {
    // OpenAgent's folders stay, the dashboard the command runs among them, so the command can run again.
    io.err('The hosts line, the port rule and the `openagent` command are still there: run `openagent --uninstall` again to take them off.')
    return 1
  }
  await rm(dir, { recursive: true, force: true })
  for (const folder of platform.folders(env)) await rm(folder, { recursive: true, force: true })
  io.out('◆ OpenAgent is off this computer. Your projects and their agents’ records are left as they were.')
  if (left) io.out(`  ${left}`)
  return 0
}
