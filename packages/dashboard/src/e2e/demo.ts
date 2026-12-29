// The demo (see README.md): the real dashboard, started by its CLI as a person starts it, on a
// throwaway home with fixture projects, with the distribution whose host scripts the runs
// (`distribution.ts`), as its own `openagent` runs it (`openagent-bin.ts`).
// Every page and every flow of the product, offline, free, and the same each time: `pnpm demo`
// serves it to a person, and the browser smoke tests drive it.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { foldersOf } from '@openagt/local-data'
import { projectId } from '@openagt/projects'
import type { AgentMeta, AgentStatus } from '@openagt/sessions'
import type { ModuleAgent } from '@openagt/sessions-ui/server'
import { DEMO_UPDATES_ENV } from './fake-updates.js'
import { FIXTURE_PLUGINS, makeFixtureRepo } from './fixture.js'
import { designFiles, SHOP_DESIGNS } from './demo-designs.js'

/** The demo's `openagent`: the dashboard's command with the demo's distribution, its runs scripted. */
const CLI = fileURLToPath(new URL('./openagent-bin.js', import.meta.url))

/** A project of the demo, as the dashboard has it. */
export interface DemoProject {
  name: string
  cwd: string
  /** The id the dashboard's RPCs and pages key it by: `<url>/<id>` opens its page. */
  id: string
}

export interface Demo {
  /** The dashboard's address. */
  url: string
  /** The throwaway home everything lives in; `stop()` removes it. */
  home: string
  /** The project the dashboard has from the start. */
  project: DemoProject
  /** A fixture repo the dashboard does not have yet: the one to add. */
  toAdd: string
  /** Call one of the dashboard's RPCs, as its page does. */
  call<T = unknown>(name: string, ...args: unknown[]): Promise<T>
  /** Call function `name` of the server part of the package `pkg`, in `project` or, with null, in none: what it answers, or why the call was refused. */
  callPart<T>(pkg: string, name: string, project: string | null, input: object): Promise<T | { ok: false; error: string }>
  /** The sessions of `project`, as a module lists them. */
  agentsOf(project: string): Promise<ModuleAgent[]>
  /** Poll the project's runs until one is in one of `states`. */
  waitAgent(agentId: string, states: AgentStatus[], timeoutMs?: number): Promise<AgentMeta>
  /** Settles when the dashboard's process ends, by `stop()` or on its own: its exit code, or the signal that ended it. */
  exited: Promise<number | NodeJS.Signals | null>
  /**
   * Stop the dashboard as a service stops it to start it again (a SIGTERM: the runs at work pause, and
   * go on once it is back), then start it again on the same home and port, as its launcher does
   * after an update. `meanwhile` runs once it is gone, before it starts again.
   */
  restart(meanwhile?: () => Promise<void>): Promise<void>
  /** Stop every run still working, then the dashboard, then remove the home. */
  stop(): Promise<void>
}

export interface DemoOptions {
  /** The port the dashboard binds. 0, the default, is a free one: the demo never joins a dashboard already running. */
  port?: number
  /** Start a run in each state a page shows: done with a commit, waiting on a question, and working. */
  seed?: boolean
  /** Where the dashboard's own lines go (the CLI's and its server logs). Dropped when not given. */
  log?: (line: string) => void
  /** OpenAgent as installed from a git checkout or from npm, with updates out (`fake-updates.ts`); unsaid, a checkout that runs main. */
  install?: 'checkout' | 'npm'
}

/** What the demo's project holds: two tickets, for the Tickets page, and four designs, for the Designs page. */
const SHOP_FILES: Record<string, string> = {
  'README.md': '# shop\n\nThe demo project: a small web shop.\n',
  'AGENTS.md': '- Prices are in cents, never in floats\n',
  'checkout/AGENTS.md': '- A card number is never logged\n',
  // Two skills of its own, committed as a project keeps them: the Skills line under the message box lists them.
  '.claude/skills/deploy/SKILL.md': '---\nname: deploy\ndescription: Deploy the shop to its server, when the person asks to ship it.\n---\n\n# Deploy\n\nBuild the shop, then copy the build to its server.\n',
  '.claude/skills/release-notes/SKILL.md': '---\nname: release-notes\ndescription: Write the release notes of the next version from the pull requests merged since the last one.\n---\n\n# Release notes\n\nOne line per merged pull request, newest first.\n',
  'tickets/2026-08-01_login-page.md': 'priority: 8\n\n# Login page\n\n## TLDR\n\nAdd a login page with session cookies.\n',
  'tickets/2026-08-02_dark-mode.md': '# Dark mode\n\n## TLDR\n\nHonor prefers-color-scheme.\n',
  // Its designs: the Designs page's cards, one picked, one built, one open.
  ...Object.assign({}, ...SHOP_DESIGNS.map(designFiles)),
}

/** The seeded runs, by what each prompt scripts the fake agent to do (fake-run-bin.ts). */
const SEEDED: Array<{ prompt: string; until: AgentStatus[] }> = [
  { prompt: 'commit a login page with session cookies', until: ['done'] },
  { prompt: 'ask which colour the login page should be', until: ['waiting'] },
  { prompt: 'hold: move the cart to a page of its own', until: ['running'] },
  // The designs plugin's session: its agent writing a design's boards, its last one still to come.
  { prompt: 'Make a design of the cart page: a few options, unfinished', until: ['running'] },
]

const DEMO_USER = { name: 'Demo', email: 'demo@example.invalid' }

/** The plugins the demo's project has on: the ones with a page of their own, and the fixture's. */
const SHOP_PLUGINS = [...FIXTURE_PLUGINS, 'logs', 'designs']

/** The variables an OpenAgent run hands its agent: an agent running the demo must not hand them on to it. */
const handedToAgents = (name: string): boolean => name.startsWith('OPENAGENT_') || name === 'AGENT_ID'

export async function startDemo(options: DemoOptions = {}): Promise<Demo> {
  if (!existsSync(CLI)) throw new Error(`no build of the dashboard at ${CLI}: run \`pnpm build\` first`)
  const home = mkdtempSync(join(tmpdir(), 'openagent-demo-'))
  const shop = join(home, 'projects', 'shop')
  const toAdd = join(home, 'projects', 'blog')
  const config = join(home, '.config')
  await mkdir(shop, { recursive: true })
  await mkdir(toAdd, { recursive: true })
  // The person the dashboard names is the home's git user: "Demo", not whoever runs the demo.
  await writeFile(join(home, '.gitconfig'), `[user]\n\tname = ${DEMO_USER.name}\n\temail = ${DEMO_USER.email}\n`)
  // Every commit is the demo's person's, so nobody else is among the project's members; and each
  // origin stands outside its project's folder, in a hidden one the picker does not look into, so
  // the project's files are its own alone.
  for (const [cwd, files] of [
    [shop, SHOP_FILES],
    [toAdd, { 'README.md': '# blog\n\nThe project to add from the dashboard.\n' }],
  ] as const) {
    await makeFixtureRepo(cwd, files, { user: DEMO_USER, origin: join(home, '.origins', `${basename(cwd)}.git`), folders: foldersOf({ XDG_CONFIG_HOME: config }) })
  }
  const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !handedToAgents(name)))
  // Its temporary folder in the home too, so what the dashboard leaves there goes with it.
  await mkdir(join(home, 'tmp'))
  Object.assign(env, { HOME: home, XDG_CONFIG_HOME: config, TMPDIR: join(home, 'tmp') }, options.install ? { [DEMO_UPDATES_ENV]: options.install } : {})
  // Started in the home, which is no repository, so the CLI adds no project of its own. A process
  // group of its own: a Ctrl+C at the terminal reaches only the demo, which stops the runs first.
  const spawnCli = (port: number) => spawn(process.execPath, [CLI, '--port', String(port)], { cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  let cli = spawnCli(options.port ?? 0)
  /** Signal the dashboard and what it started that is still in its group (its long-polls outlive it a while). */
  const signalGroup = (signal: NodeJS.Signals): void => {
    try {
      process.kill(-cli.pid!, signal)
    } catch {
      // Nothing of the group is left.
    }
  }
  const killCli = (): void => signalGroup('SIGKILL')
  /**
   * End what the dashboard started and left behind in its group, then remove the home. Retried: what
   * the dashboard started on its own (a coding agent's CLI asked for its usage) can still be writing
   * into the home for a moment after the dashboard is gone. A home left behind is said, not thrown,
   * so it never hides why the demo stopped.
   */
  const removeHome = async (): Promise<void> => {
    signalGroup('SIGTERM')
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch((err: unknown) => {
      process.stderr.write(`the demo could not remove ${home}: ${err instanceof Error ? err.message : String(err)}\n`)
    })
  }
  process.once('exit', killCli)
  const exitOf = (child: typeof cli) => new Promise<number | NodeJS.Signals | null>(resolvePromise => child.once('exit', (code, signal) => resolvePromise(code ?? signal)))
  let exited = exitOf(cli)
  /** The address the dashboard says it serves, once it does. */
  const served = (): Promise<string> =>
    new Promise<string>((resolvePromise, rejectPromise) => {
      const said: string[] = []
      for (const stream of [cli.stdout, cli.stderr]) {
        createInterface({ input: stream }).on('line', line => {
          said.push(line)
          options.log?.(line)
          const bound = /dashboard running: (\S+)/.exec(line)
          if (bound) resolvePromise(bound[1]!)
        })
      }
      void exited.then(code => rejectPromise(new Error(`the dashboard exited (${code}) before it served:\n${said.join('\n')}`)))
    })

  const url = await served().catch(async (err: unknown) => {
    process.removeListener('exit', killCli)
    await removeHome()
    throw err
  })

  async function call<T = unknown>(name: string, ...args: unknown[]): Promise<T> {
    // Same-origin, as the page's own calls are.
    const response = await fetch(`${url}/_rpc/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(args) })
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`)
    const text = await response.text()
    return (text ? (JSON.parse(text) as { ret?: T }).ret : undefined) as T
  }

  async function callPart<T>(pkg: string, name: string, project: string | null, input: object): Promise<T | { ok: false; error: string }> {
    const called = await call<{ ok: true; output: T } | { ok: false; error: string }>(`${encodeURIComponent(pkg)}/${name}`, project, input)
    return called.ok ? called.output : called
  }

  // The updates it shows stay out until one is pressed, rather than go in by themselves after a minute.
  if (options.install) await call('setUpdateAutomatically', false)

  const id = projectId(resolve(shop))
  const project: DemoProject = { name: 'shop', cwd: shop, id }

  async function waitAgent(agentId: string, states: AgentStatus[], timeoutMs = 30_000): Promise<AgentMeta> {
    const deadline = Date.now() + timeoutMs
    let last: AgentMeta | undefined
    for (;;) {
      const read = await callPart<AgentMeta | null>('@openagt/sessions-ui', 'session', id, { agentId })
      if (read && 'error' in read) throw new Error(`run ${agentId} was not read: ${read.error}`)
      last = read ?? undefined
      if (last && states.includes(last.status)) return last
      if (Date.now() > deadline) throw new Error(`run ${agentId} did not get to ${states.join('/')} (last seen: ${last?.status})`)
      await new Promise(r => setTimeout(r, 200))
    }
  }

  async function agentsOf(project: string): Promise<ModuleAgent[]> {
    const read = await callPart<ModuleAgent[]>('@openagt/sessions-ui', 'listed', project, {})
    if ('error' in read) throw new Error(`the sessions of ${project} were not read: ${read.error}`)
    return read
  }

  async function stop(): Promise<void> {
    process.removeListener('exit', killCli)
    // A run is a process of its own and outlives the dashboard: each one still working is stopped
    // the way the Stop button stops it, and waited out, so none writes into the home being removed.
    const projects = await call<Array<{ id: string }>>('onProjects').catch(() => [])
    for (const { id: project } of projects) {
      const working = (await agentsOf(project).catch(() => [])).filter(agent => agent.status === 'running')
      for (const agent of working) await callPart('@openagt/sessions-ui', 'stop', project, { agentId: agent.id }).catch(() => {})
      const deadline = Date.now() + 10_000
      while (Date.now() < deadline) {
        const still = (await agentsOf(project).catch(() => [])).some(agent => agent.status === 'running')
        if (!still) break
        await new Promise(r => setTimeout(r, 200))
      }
    }
    if (cli.exitCode === null) {
      cli.kill('SIGINT')
      const timer = setTimeout(killCli, 10_000)
      await exited
      clearTimeout(timer)
    }
    await removeHome()
  }

  async function restart(meanwhile?: () => Promise<void>): Promise<void> {
    cli.kill('SIGTERM')
    await exited
    await meanwhile?.()
    cli = spawnCli(Number(new URL(url).port))
    exited = exitOf(cli)
    const again = await served()
    if (again !== url) throw new Error(`the dashboard came back at ${again}, not ${url}`)
  }

  try {
    // As the Add-project dialog adds one: `projects-ui`'s own function.
    const added = await callPart<{ ok: boolean; error?: string }>('@openagt/projects-ui', 'addProject', null, { path: shop })
    if (!added.ok) throw new Error(`could not add the demo project: ${added.error}`)
    // It has on every plugin with a page of its own, so each page can be walked.
    for (const plugin of SHOP_PLUGINS) {
      const switched = await call<{ ok: boolean; error?: string }>('sendSwitchPlugin', plugin, true, id)
      if (!switched.ok) throw new Error(`could not switch ${plugin} on in the demo project: ${switched.error}`)
    }
    if (options.seed) {
      for (const { prompt, until } of SEEDED) {
        const started = await callPart<{ ok: true; agentId: string }>('@openagt/sessions-ui', 'start', id, { prompt, options: { 'git-branches': { worksIn: 'branch' } } })
        if (!started.ok) throw new Error(`could not start "${prompt}": ${started.error}`)
        await waitAgent(started.agentId, until)
      }
    }
  } catch (err) {
    await stop().catch(() => {})
    throw err
  }

  return {
    url,
    home,
    project,
    toAdd,
    call,
    callPart,
    agentsOf,
    waitAgent,
    get exited() {
      return exited
    },
    restart,
    stop,
  }
}
