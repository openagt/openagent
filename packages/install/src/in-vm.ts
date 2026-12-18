import { changeSecurity } from '@openagt/hooks'
import { DASHBOARD_PORT } from './address.js'
import { answersAt, dashboardVars, lastingDashboard, until } from './install.js'
import { addLauncherLines } from './launcher.js'
import { linux } from './linux.js'
import type { InstallIO } from './platform.js'
import { run } from './run.js'

/**
 * `npx @openagt/install --in-vm`: OpenAgent in the VM its computer's OpenAgent just made
 * (`@openagt/secure`), which runs this there. The dashboard starts with the VM, and the
 * `openagent` command runs it, as on a computer; no name, certificate or port of 443 is set up: the
 * computer's OpenAgent sends those on to it. What it knows of itself from its first start on: that it
 * is in a VM, and Secure Mode on, with the plugin that is it, `secure`, switched on. Run again, it
 * does the same.
 */
export async function installInVm(io: InstallIO, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  try {
    const dashboard = await lastingDashboard(linux.appDir(env), io)
    changeSecurity({ vm: 'inside', secureMode: true }, env)
    // The VM's own user is its administrator, asked no password.
    await run('sudo', ['-n', '/bin/sh', '-c', addLauncherLines({ node: process.execPath, dashboard })])
    const output = await linux.startDashboard({ node: process.execPath, dashboard, vars: dashboardVars(env) }, env)
    const dashboardUrl = `http://127.0.0.1:${DASHBOARD_PORT}`
    if (!(await until(() => answersAt(`${dashboardUrl}/`), 60_000))) {
      io.err(`The dashboard does not answer in the VM. What it says is in ${output}.`)
      return 1
    }
    const refused = await switchPluginOn(dashboardUrl, SECURE_PLUGIN)
    if (refused === undefined) return 0
    io.err(`OpenAgent runs in the VM, but its plugin ${SECURE_PLUGIN} was not switched on: ${refused}`)
  } catch (err) {
    io.err(`OpenAgent could not be installed in the VM: ${err instanceof Error ? err.message : String(err)}`)
  }
  return 1
}

/** The plugin Secure Mode and the VM are, by its module's name. */
export const SECURE_PLUGIN = 'secure'

/**
 * Switch the plugin `name` on in the dashboard at `url`, as its Settings › Plugins does, through its
 * own call rather than its store: why not, in words, or nothing once it is on.
 */
export async function switchPluginOn(url: string, name: string): Promise<string | undefined> {
  try {
    const res = await fetch(`${url}/_rpc/sendSwitchPlugin`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([name, true]), signal: AbortSignal.timeout(10_000) })
    const said = (await res.json().catch(() => ({}))) as { ret?: { ok: boolean; error?: string }; error?: string }
    if (said.ret?.ok === true) return undefined
    return said.ret?.error ?? said.error ?? `the dashboard answered ${res.status}`
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
