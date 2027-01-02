import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { runOpenAgent, DEFAULT_OPENAGENT_PORT, type RunOpenAgentOptions } from '../openagent.js'
import { joinRunningDashboard } from '../join-dashboard.js'
import type { StartedProject } from '../dashboard/types.js'
import { handDownDistribution } from './distribution.js'
import { openInBrowser } from './browser.js'
import { keptData, offerToDelete } from './kept-data.js'
import { NEW_SEGMENT } from '../project-address.js'
import { openagentPackage, openagentVersion } from '../version.js'
import { loadHandedDown, type ModuleDefinition } from '@openagt/plugins'
import type { CliCommand, UiPlugin } from '../plugin.js'
import { helpRows, helpText, unknownWord, usageError } from '@openagt/command'
import { launchedOf } from '../update/install.js'
import type { UpdateSource } from '../update/source.js'
import { launch, LAUNCHER_ENV, RESTART_CODE, RESTARTED_ENV } from '../update/launcher.js'
import { runUpdateCommand } from '../update/update-command.js'

export type { DashboardDistribution } from '../distribution-packages.js'
export { openInBrowser } from './browser.js'
export type { UpdateChange, UpdateFrom, UpdateSource } from '../update/source.js'

/** Where the CLI writes. Injectable so tests capture output. */
export interface CliIO {
  out: (line: string) => void
  err: (line: string) => void
  /** Ask the person in this terminal, and answer what they typed; nothing when they closed it, or where nobody can answer. Absent, nobody can. */
  ask?: (question: string) => Promise<string | undefined>
}

const defaultIO: CliIO = {
  out: line => process.stdout.write(line + '\n'),
  err: line => process.stderr.write(line + '\n'),
  ask: question =>
    new Promise(resolve => {
      if (!process.stdin.isTTY || !process.stdout.isTTY) return resolve(undefined)
      const terminal = createInterface({ input: process.stdin, output: process.stdout })
      let answer: string | undefined
      terminal.question(question, said => {
        answer = said
        terminal.close()
      })
      // Ctrl+C and Ctrl+D close it unanswered, with the cursor still behind the question.
      terminal.once('close', () => {
        if (answer === undefined) process.stdout.write('\n')
        resolve(answer)
      })
    }),
}

/** The command's help: with the words its modules add (`ui.commands`), and `--uninstall` where the distribution removes OpenAgent from the computer. */
const helpOf = (uninstall: boolean, commands: readonly CliCommand[]): string => `OpenAgent — autonomous AI programming, with an agent provider.

${helpRows([
  'Usage:',
  ['openagent', 'Start the dashboard in this terminal. Ctrl+C stops it, but not the sessions: their agents keep working. In a Git repository, it also adds the repository to your projects and opens its page. If the dashboard is already running, it uses that one.'],
  ...commands.map((command): [string, string] => [`openagent ${command.name}`, command.about]),
  'Options:',
  ['--port <n>', 'Dashboard port (default: 4200).'],
  ['--update', "Update OpenAgent to the latest npm release or, when it runs from a git checkout, to the newest commit of GitHub's main (or of the branch it follows). A dashboard running on --port restarts with the update; its sessions keep working."],
  ['-h, --help', 'Show this help.'],
  ['-v, --version', 'Print the version.'],
  ...(uninstall ? [['--uninstall', 'Uninstall OpenAgent from this computer. Your projects stay. It asks whether to delete your session logs, settings and accounts too.'] as [string, string]] : []),
])}

${helpText('The dashboard listens on this computer only.')}

${helpText('Everything else is done in the dashboard, such as starting a session.')}`

/** What the CLI itself accepts: four options, no verbs (D4). */
export interface CliArgs {
  help: boolean
  version: boolean
  /** `--update`: update OpenAgent, from GitHub main or npm's releases as it is installed (`update/update-command.ts`). */
  update?: boolean
  /** `--port <n>`: the port the dashboard binds. Default {@link DEFAULT_OPENAGENT_PORT}; `0` is ephemeral. */
  port?: number
  error?: string
}

/**
 * Parse argv (without the node/script prefix). Pure and testable.
 *
 * Four options and nothing else: `--port` because it is the one thing a browser cannot be asked
 * and a dashboard cannot serve about itself; `--help` and `--version` because a command with
 * options owes the user both; `--update` because an update of a copy is typed on a computer
 * whose dashboard may not run. The command runs no agent (#1774): a session is started
 * from the dashboard.
 */
export function parseArgs(argv: string[]): CliArgs {
  const opts: CliArgs = { help: false, version: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    switch (arg) {
      case '--help':
      case '-h':
        opts.help = true
        break
      case '--version':
      case '-v':
        opts.version = true
        break
      case '--update':
        opts.update = true
        break
      case '--port': {
        const port = portOf(argv[++i])
        if (port !== undefined) opts.port = port
        else opts.error ??= 'invalid --port: must be a port number from 0 to 65535'
        break
      }
      default:
        // The first thing that could not be read is the one told: what follows an unknown option is its value, not a command.
        opts.error ??= unknownWord(arg)
    }
  }
  return opts
}

/** `value` read as a port to bind, `0` for a free one; undefined when it names no port. */
export function portOf(value: string | undefined): number | undefined {
  const port = value?.trim() ? Number(value) : NaN
  return Number.isInteger(port) && port >= 0 && port <= 65535 ? port : undefined
}

/** What a distribution runs this command with: its `openagent` is this one, serving its modules. */
export interface CliOptions {
  /**
   * The path of the distribution's file (`@openagt/dashboard`'s `distribution.js`), which
   * default-exports its {@link DashboardDistribution}: the packages and modules OpenAgent runs.
   * The package above it is the one OpenAgent is installed as, whose version it says.
   */
  distribution: string
  /**
   * What `openagent --uninstall` runs, handed the words typed with it: the distribution's install,
   * removing OpenAgent from this computer (#2394, decision 39), once every module said it may and
   * removed its own (`ui.uninstall`). Absent, the command has no `--uninstall`.
   */
  uninstall?: (argv: string[]) => Promise<number>
  /**
   * Started as the `openagent` command, from the script `launch` names: bare `openagent` serves the
   * dashboard under its launcher (`update/launcher.ts`), which starts it again into an update.
   * Absent, it serves in this process.
   */
  launch?: string
  /**
   * What bare `openagent` does before it reads anything of this computer's and serves, while no other
   * OpenAgent does: a distribution brings there the files one before it wrote up to date.
   */
  prepare?: () => Promise<void>
  /** Where OpenAgent's updates come from; what it is installed as says when unsaid (`update/install.ts`). The demo's are scripted. */
  updates?: UpdateSource
  io?: CliIO
}

/**
 * The `openagent` command, as a distribution runs it (#2394): `ui` has no modules of its own, and
 * serves the ones of the distribution it is handed.
 */
export async function runCli(argv: string[], opts: CliOptions): Promise<number> {
  const io = opts.io ?? defaultIO
  // Set in this process's own environment before anything: everything the dashboard starts
  // inherits it, and it says which package OpenAgent is, and so its version.
  handDownDistribution(process.env, opts.distribution)
  // Homebrew runs node from a folder of its version, which its next upgrade deletes: what is started from here on takes the path that leads to the one installed.
  const node = process.execPath.replace(/\/Cellar\/([^/]+)\/[^/]+\//, '/opt/$1/')
  if (existsSync(node)) process.execPath = node
  const at = argv.indexOf('--uninstall')
  if (at !== -1 && opts.uninstall) return uninstall(argv.filter((_, i) => i !== at), opts.uninstall, io)
  // A word, not an option: one a module adds (`ui.commands`), else told as unknown.
  const word = argv[0]
  const command = word !== undefined && !word.startsWith('-') ? (await commandsOf(await modules())).find(one => one.name === word) : undefined
  if (command) return command.run(argv.slice(1))
  const args = parseArgs(argv)
  if (args.error) {
    io.err(usageError('openagent', args.error))
    return 2
  }
  if (args.help) {
    io.out(helpOf(opts.uninstall !== undefined, commandsOf(await modules())))
    return 0
  }
  if (args.version) {
    io.out(openagentVersion())
    return 0
  }
  if (args.update) return runUpdateCommand({ port: args.port ?? DEFAULT_OPENAGENT_PORT, out: io.out, err: io.err })
  // The dashboard runs under the launcher, which starts it again into an update.
  const own = openagentPackage()
  if (opts.launch !== undefined && process.env[LAUNCHER_ENV] === undefined && own) return launch({ ...launchedOf(own), script: opts.launch, argv })
  // Everything else is bare `openagent`: serve the dashboard in the foreground until Ctrl-C.
  return runOpenAgentCommand(args, io, opts)
}

/**
 * Bare `openagent`: run the dashboard server in the foreground (#456), so its logs and any
 * server-thrown errors are visible and Ctrl+C stops it. Blocks until the server is signalled
 * (SIGINT/SIGTERM).
 */
async function runOpenAgentCommand(args: CliArgs, io: CliIO, { updates, prepare }: Pick<CliOptions, 'updates' | 'prepare'>): Promise<number> {
  const port = args.port ?? DEFAULT_OPENAGENT_PORT
  // The folder this was typed in, handed over: the modules make it a project when it is in a repository.
  const project = process.cwd()
  // Started again after an update, it was typed long ago: a project removed since stays removed, and no page opens. Not handed down to what the dashboard starts.
  const again = process.env[RESTARTED_ENV] !== undefined
  delete process.env[RESTARTED_ENV]
  let ended: Awaited<ReturnType<typeof runOpenAgent>>
  try {
    let url = ''
    ended = await runOpenAgent({
      port,
      ...(updates ? { updates } : {}),
      ...(prepare ? { prepare } : {}),
      onListening: state => {
        url = state.url
        io.out(`◆ dashboard running: ${state.url}`)
        io.out('  Ctrl+C to stop the dashboard. Server logs stream below.')
        printStartupFooter(io)
      },
      // Outside a repository there is no project to open: the Overview, where one is added.
      ...(again ? {} : { project, onProject: (started: StartedProject | undefined) => (started ? openProject(url, started, io) : openInBrowser(url)) }),
    })
  } catch (err) {
    // Another dashboard has the port (#2141): this one hands it the folder rather than failing.
    // An ephemeral port never collides, so it never joins.
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE' && port !== 0) return joinRunning(port, project, io)
    io.err(`could not start the dashboard: ${whyNot(err, port)}`)
    return 1
  }
  if (ended === 'restart') {
    io.out('◆ dashboard starting again.')
    return RESTART_CODE
  }
  io.out('◆ dashboard stopped.')
  return 0
}

/** Why the dashboard did not start, in words where they are plain. */
function whyNot(err: unknown, port: number): string {
  const { code, syscall, path } = err as NodeJS.ErrnoException
  if (code === 'EACCES' && syscall === 'listen') return `your user is not allowed to use port ${port}. Pass --port <n> with a port from 1024 up.`
  if (code === 'EACCES' && path !== undefined) return `your user is not allowed to write ${path}. Give it write access there, then run this again.`
  return err instanceof Error ? err.message : String(err)
}

/**
 * Say where the project is and open its "New agent session" page (`/<project>/new`), which picks it
 * in the sidebar too. What is printed is the address the page shows; what is opened is its id, which
 * always opens it, whatever the page's modules call their pages: the dashboard then writes the
 * address in its place.
 */
function openProject(url: string, started: StartedProject, io: CliIO): void {
  if (started.added) io.out(`◆ project added: ${started.path}`)
  io.out(`◆ project: ${url}/${encodeURIComponent(started.address)}/${NEW_SEGMENT}`)
  openInBrowser(`${url}/${encodeURIComponent(started.id)}/${NEW_SEGMENT}`)
}

/**
 * A dashboard runs on the port already: hand it the repository this was typed in, open the page,
 * and end, since this process serves nothing. What holds the port may be no dashboard at all.
 */
async function joinRunning(port: number, project: string, io: CliIO): Promise<number> {
  const running = await joinRunningDashboard(port, project)
  if (!running.joined) {
    io.err(`could not start the dashboard: port ${port} is taken by another program. Pass --port <n> to use another one.`)
    return 1
  }
  io.out(`◆ dashboard already running: ${running.url}`)
  const version = openagentVersion()
  if (running.version !== version) io.out(`  It runs OpenAgent v${running.version}; this is v${version}. Stop it and run this again to use v${version}.`)
  if (!running.project) {
    // Outside a repository there is no project to open: the Overview, where one is added.
    openInBrowser(running.url)
    return 0
  }
  if (!running.project.ok) {
    io.err(`could not add ${project}: ${running.project.error}`)
    return 1
  }
  openProject(running.url, running.project, io)
  return 0
}

/**
 * The startup footer every dashboard path prints (#312): the version. Whether a newer one is out is
 * Settings › Updates', which follows what OpenAgent is installed as (`update/install.ts`).
 */
export function printStartupFooter(io: CliIO): void {
  io.out(`◆ OpenAgent v${openagentVersion()}`)
}

/** The distribution's modules, every one: a plugin's too, on or off, as what it put on this computer is there either way. */
async function modules(): Promise<readonly (ModuleDefinition & Partial<UiPlugin>)[]> {
  return (await loadHandedDown())?.modules ?? []
}

/** The words the modules add to the command, in the distribution's order; a second one of a word is left out. */
function commandsOf(modules: readonly Partial<UiPlugin>[]): CliCommand[] {
  const commands = new Map<string, CliCommand>()
  for (const command of modules.flatMap(module => module.ui?.commands ?? [])) if (!commands.has(command.name)) commands.set(command.name, command)
  return [...commands.values()]
}

/**
 * `openagent --uninstall`: every module is asked first whether OpenAgent may go (`ui.uninstall`),
 * and a module's reason not to stops it before anything is touched. Then each module removes what
 * it put here, while OpenAgent's files, its own among them, are still there; one that fails stops
 * it, so that it can run again. The install removes OpenAgent last, and the person is asked
 * whether what it kept of theirs goes too ({@link offerToDelete}). Its help is the install's alone.
 */
async function uninstall(argv: string[], install: (argv: string[]) => Promise<number>, io: CliIO): Promise<number> {
  if (argv.some(arg => arg === '--help' || arg === '-h')) return install(argv)
  const all = await modules()
  const refused = (
    await Promise.all(
      all.map(async module => {
        const check = module.ui?.uninstall?.check
        return check ? check().catch((err: unknown) => `${module.name} could not check whether OpenAgent can be uninstalled: ${err instanceof Error ? err.message : String(err)}`) : undefined
      }),
    )
  ).filter(reason => reason !== undefined)
  if (refused.length > 0) {
    for (const reason of refused) io.err(reason)
    return 1
  }
  for (const module of all) {
    const failed = await module.ui?.uninstall?.remove?.().then(
      () => undefined,
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    )
    if (failed === undefined) continue
    io.err(`${module.name} could not remove what it put on this computer: ${failed}`)
    io.err('OpenAgent is still installed: run `openagent --uninstall` again.')
    return 1
  }
  const code = await install(argv)
  return code === 0 ? offerToDelete(keptData(all), io) : code
}
