import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir, release } from 'node:os'
import { dirname, join } from 'node:path'
import { LOCAL_ADDRESS } from '@openagt/local-data/secure-address'
import { linuxForwarding } from './old-forwarding.js'
import type { Platform } from './platform.js'
import { run, succeeds } from './run.js'

/**
 * What the install puts on a Linux computer. Its files are text, made by pure functions a test
 * reads; {@link linux} writes them.
 */

/** What starts the dashboard at login: a systemd service of the person's own. */
export const DASHBOARD_UNIT = 'openagent-dashboard.service'

/** `value` as one word of a systemd unit file; `exec` for a command line, which also reads `$`. */
export function unitWord(value: string, opts: { exec?: boolean } = {}): string {
  let word = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%')
  if (opts.exec) word = word.replaceAll('$', '$$$$')
  return `"${word}"`
}

/**
 * The person's service that runs the dashboard from login on, in their home folder. It runs with
 * the variables of the install's terminal it needs (`vars`): a service's own `PATH` finds no `git`,
 * `gh` or agent provider the person installed in their home, and a moved config folder holds the
 * registry. Started again only when it fails: a dashboard that ends well (one ran on its port
 * already, and it handed over) stays ended. A stop signals the dashboard alone
 * (`KillMode=process`): it pauses the sessions at work where they can go on, which the next start
 * resumes (#2452). One that crashes leaves them at work, and the next start finds them (#3244);
 * with systemd's default, every session's process would be ended with it, mid-turn.
 */
export function dashboardUnit(opts: { node: string; dashboard: string; vars: { [name: string]: string } }): string {
  return `[Unit]
Description=OpenAgent dashboard, at ${LOCAL_ADDRESS}

[Service]
ExecStart=${unitWord(opts.node, { exec: true })} ${unitWord(opts.dashboard, { exec: true })}
WorkingDirectory=%h
${Object.entries(opts.vars)
  .map(([name, value]) => `Environment=${unitWord(`${name}=${value}`)}`)
  .join('\n')}
Restart=on-failure
KillMode=process

[Install]
WantedBy=default.target
`
}

/**
 * The entry that lists OpenAgent in the desktop's menu of applications (#2787), as the freedesktop
 * desktop entry spec has it, which GNOME, KDE, XFCE and the others read: it opens the address,
 * where the login's dashboard answers, with the logo at `icon`, its absolute path.
 */
export function desktopEntry(icon: string): string {
  return `[Desktop Entry]
Type=Application
Name=OpenAgent
Comment=Autonomous AI programming, at ${LOCAL_ADDRESS}
Exec=xdg-open ${LOCAL_ADDRESS}
Icon=${icon}
Terminal=false
Categories=Development;
`
}

/**
 * The logo, in color as openagent.build shows it (#2792), in the `@openagt/ui` the `dashboard` file
 * runs with, which stays as long as the install does. Not the tab's `logo-gray.svg`, the knot of a
 * dashboard where no agent runs, nor its `logo-animated.svg`, which KDE's menu could animate.
 */
export function dashboardLogo(dashboard: string): string {
  return join(dirname(createRequire(dashboard).resolve('@openagt/ui/package.json')), 'dist', 'dashboard-bundle', 'logo.svg')
}

/** Where the install keeps what it puts in the person's home. */
function places(env: NodeJS.ProcessEnv) {
  const home = env.HOME || homedir()
  const data = env.XDG_DATA_HOME || join(home, '.local', 'share')
  return {
    home,
    // systemd's own folder for a person's services, which it reads whatever the terminal's variables say.
    unit: join(home, '.config', 'systemd', 'user', DASHBOARD_UNIT),
    /** The desktop's menu of applications lists the entries of this folder. */
    menuEntry: join(data, 'applications', 'openagent.desktop'),
    app: join(data, 'openagent'),
  }
}

const user = (args: string[]) => ['--user', ...args]

export const linux: Platform = {
  async unable() {
    if (release().toLowerCase().includes('microsoft')) {
      return 'This is Linux on Windows (WSL), which stops once its last terminal is closed, and the dashboard with it. Run `npx @openagt/dashboard` instead.'
    }
    if (!(await succeeds('systemctl', user(['show-environment'])))) {
      return 'Starting the dashboard when you sign in needs systemd, which is not running for your user. Run `npx @openagt/dashboard` instead.'
    }
    return undefined
  },
  async stopDashboard() {
    if (!(await succeeds('systemctl', user(['is-active', '--quiet', DASHBOARD_UNIT])))) return false
    await run('systemctl', user(['stop', DASHBOARD_UNIT]))
    return true
  },
  appDir: env => places(env).app,
  async startDashboard(opts, env) {
    const place = places(env)
    await mkdir(dirname(place.unit), { recursive: true })
    await writeFile(place.unit, dashboardUnit(opts))
    await run('systemctl', user(['daemon-reload']))
    await run('systemctl', user(['enable', DASHBOARD_UNIT]))
    await run('systemctl', user(['restart', DASHBOARD_UNIT]))
    await mkdir(dirname(place.menuEntry), { recursive: true })
    await writeFile(place.menuEntry, desktopEntry(dashboardLogo(opts.dashboard)))
    return `\`journalctl --user -u ${DASHBOARD_UNIT}\``
  },
  openCommand: 'xdg-open',
  async removeDashboard(env) {
    await run('systemctl', user(['disable', '--now', DASHBOARD_UNIT])).catch(() => {})
    await rm(places(env).unit, { force: true })
    await rm(places(env).menuEntry, { force: true })
    await run('systemctl', user(['daemon-reload'])).catch(() => {})
  },
  dashboardInstalled: env => existsSync(places(env).unit),
  folders: env => [places(env).app],
  forwarding: linuxForwarding,
}
