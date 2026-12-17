import { changeSecurity } from '@openagt/hooks'
import { DASHBOARD_PORT } from './address.js'
import { answersAt, dashboardVars, lastingDashboard, until } from './install.js'
import { addLauncherLines } from './launcher.js'
import { linux } from './linux.js'
import type { InstallIO } from './platform.js'
import { run } from './run.js'

/**
 * `npx @openagt/install --in-vm`: OpenAgent in the VM its computer's OpenAgent just made
 * (`@openagt/security`), which runs this there. The dashboard starts with the VM, and the
 * `openagent` command runs it, as on a computer; no name, certificate or port of 443 is set up: the
 * computer's OpenAgent sends those on to it. What it knows of itself from its first start on: that it
 * is in a VM, and Secure Mode on. Run again, it does the same.
 */
export async function installInVm(io: InstallIO, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  try {
    const dashboard = await lastingDashboard(linux.appDir(env), io)
    changeSecurity({ vm: 'inside', secureMode: true }, env)
    // The VM's own user is its administrator, asked no password.
    await run('sudo', ['-n', '/bin/sh', '-c', addLauncherLines({ node: process.execPath, dashboard })])
    const output = await linux.startDashboard({ node: process.execPath, dashboard, vars: dashboardVars(env) }, env)
    if (await until(() => answersAt(`http://127.0.0.1:${DASHBOARD_PORT}/`), 60_000)) return 0
    io.err(`The dashboard does not answer in the VM. What it says is in ${output}.`)
  } catch (err) {
    io.err(`OpenAgent could not be installed in the VM: ${err instanceof Error ? err.message : String(err)}`)
  }
  return 1
}
