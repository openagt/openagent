import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { macForwarding } from './old-forwarding.js'
import type { Platform } from './platform.js'
import { run, succeeds } from './run.js'

/**
 * What the install puts on a Mac. Its files are text, made by pure functions a test reads;
 * {@link mac} writes them.
 */

/** What starts the dashboard at login: a launch agent of the person's own. */
export const DASHBOARD_LABEL = 'build.openagent.dashboard'

/** One value in a launchd property list. */
type PlistValue = string | number | boolean | PlistValue[] | { [key: string]: PlistValue }

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function plistValue(value: PlistValue, indent: string): string {
  if (typeof value === 'string') return `${indent}<string>${escapeXml(value)}</string>`
  if (typeof value === 'number') return `${indent}<integer>${value}</integer>`
  if (typeof value === 'boolean') return `${indent}<${value}/>`
  if (Array.isArray(value)) return [`${indent}<array>`, ...value.map(item => plistValue(item, indent + '  ')), `${indent}</array>`].join('\n')
  return [`${indent}<dict>`, ...Object.entries(value).flatMap(([key, item]) => [`${indent}  <key>${escapeXml(key)}</key>`, plistValue(item, indent + '  ')]), `${indent}</dict>`].join('\n')
}

/** A launchd property list holding `dict`. */
export function plist(dict: { [key: string]: PlistValue }): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
${plistValue(dict, '')}
</plist>
`
}

/**
 * The launch agent that runs the dashboard from login on, as the person, in their home folder.
 * It runs with the variables of the install's terminal it needs (`vars`): a launch agent's own
 * `PATH` finds no `git`, `gh` or agent provider the person installed, and a moved config folder
 * holds the registry. Started again only when it fails: a dashboard that ends well (one ran on its
 * port already, and it handed over) stays ended.
 */
export function dashboardPlist(opts: { node: string; dashboard: string; home: string; vars: { [name: string]: string }; log: string }): string {
  return plist({
    Label: DASHBOARD_LABEL,
    ProgramArguments: [opts.node, opts.dashboard],
    WorkingDirectory: opts.home,
    EnvironmentVariables: opts.vars,
    RunAtLoad: true,
    KeepAlive: { SuccessfulExit: false },
    StandardOutPath: opts.log,
    StandardErrorPath: opts.log,
  })
}

/** Where the install keeps what it puts on this Mac. */
function places(env: NodeJS.ProcessEnv) {
  const home = env.HOME || homedir()
  return {
    home,
    agent: join(home, 'Library', 'LaunchAgents', `${DASHBOARD_LABEL}.plist`),
    logs: join(home, 'Library', 'Logs', 'OpenAgent'),
    app: join(home, 'Library', 'Application Support', 'OpenAgent'),
  }
}

const uid = () => process.getuid?.() ?? 0

/** The launch agent removed from launchd, which stops the dashboard; whether it was in. */
const bootoutDashboard = () => succeeds('launchctl', ['bootout', `gui/${uid()}/${DASHBOARD_LABEL}`])

export const mac: Platform = {
  unable: async () => undefined,
  stopDashboard: bootoutDashboard,
  appDir: env => places(env).app,
  async startDashboard({ node, dashboard, vars }, env) {
    const place = places(env)
    await mkdir(place.logs, { recursive: true })
    await mkdir(dirname(place.agent), { recursive: true })
    const log = join(place.logs, 'dashboard.log')
    await writeFile(place.agent, dashboardPlist({ node, dashboard, home: place.home, vars, log }))
    await run('launchctl', ['bootstrap', `gui/${uid()}`, place.agent])
    return log
  },
  openCommand: 'open',
  async removeDashboard(env) {
    await bootoutDashboard()
    await rm(places(env).agent, { force: true })
  },
  dashboardInstalled: env => existsSync(places(env).agent),
  folders: env => [places(env).app, places(env).logs],
  forwarding: macForwarding,
}
