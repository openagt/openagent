import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { addressOfRemote, originUrl } from '@openagt/hooks'
import { errorMessage } from '../error-message.js'
import { READY_MARK, changeUrl, execLogged, short, type Exec, type UpdateChange, type UpdateSource } from './source.js'

/**
 * OpenAgent run from a git checkout of its repository (#2452), rather than installed from npm: the
 * checkout a person cloned and built once, which the `openagent` command and the machine's service
 * start. An update never builds there, nor anywhere the running server serves from: each commit of
 * main is built in a folder of its own, a worktree of the same repository kept in this user's
 * state folder, and the checkout runs the build its pointer names from then on (`launcher.ts`).
 */

/** The branch an update follows: origin's main. */
export const MAIN = 'main'

/**
 * The checkout the package in `packageDir` is part of: the folder above it with the repository's
 * workspace file and a `.git` (a folder in a clone, a file in a worktree). None for an install from
 * npm, whose package sits in a `node_modules`.
 */
export function checkoutOf(packageDir: string): string | undefined {
  for (let dir = resolve(packageDir); ; dir = dirname(dir)) {
    if (basename(dir) === 'node_modules') return undefined
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return existsSync(join(dir, '.git')) ? dir : undefined
    if (dirname(dir) === dir) return undefined
  }
}

/** Run `git` in `cwd`, resolving with what it printed, trimmed. */
export function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolvePromise, reject) =>
    execFile('git', args, { cwd, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) =>
      err ? reject(new Error(String(stderr).trim() || err.message)) : resolvePromise(String(stdout).trim()),
    ),
  )
}

/** The commit `checkout` has out. */
export function headOf(checkout: string): Promise<string> {
  return git(checkout, ['rev-parse', 'HEAD'])
}

/**
 * Where the builds of the repository live, one folder per commit, shared by every worktree of it:
 * `$XDG_STATE_HOME/openagent/builds/<repository>`, or under `~/.local/state`. Never inside the
 * checkout: a workspace under another one resolves its types through both, and TypeScript refuses
 * to write their declarations (TS2883).
 */
export async function buildsOf(checkout: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const repository = await git(checkout, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  return join(stateFolder(env), 'builds', hashOf(repository))
}

/** This user's OpenAgent state folder: `$XDG_STATE_HOME/openagent`, or under `~/.local/state`. */
export function stateFolder(env: NodeJS.ProcessEnv = process.env): string {
  return join(env['XDG_STATE_HOME'] || join(env['HOME'] || homedir(), '.local', 'state'), 'openagent')
}

/** A short name of its own for the folder at `path`. */
export function hashOf(path: string): string {
  return createHash('sha256').update(path).digest('hex').slice(0, 12)
}

/** The folder the build of `commit` is in. */
export function buildFolder(builds: string, commit: string): string {
  return join(builds, commit)
}

/** The file naming the build `checkout` runs: in its own git folder, so another worktree of the repository runs its own code. */
async function pointerOf(checkout: string): Promise<string> {
  return join(await git(checkout, ['rev-parse', '--path-format=absolute', '--git-dir']), 'openagent-build')
}

/** The commit whose build `checkout` runs, when an update built one; none when it runs its own code. */
export async function pointedBuild(checkout: string): Promise<string | undefined> {
  const said = (await readFile(await pointerOf(checkout), 'utf8').catch(() => '')).trim()
  return /^[0-9a-f]{40,64}$/.test(said) ? said : undefined
}

/** `checkout` runs the build of `commit` from its next start on. Written whole, so a start never reads half of it. */
export async function pointAt(checkout: string, commit: string): Promise<void> {
  const file = await pointerOf(checkout)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(`${file}.new`, `${commit}\n`)
  await rename(`${file}.new`, file)
}

/** Whether `ancestor` is `commit` or comes before it. */
export async function isAncestor(checkout: string, ancestor: string, commit: string): Promise<boolean> {
  return git(checkout, ['merge-base', '--is-ancestor', ancestor, commit]).then(
    () => true,
    () => false,
  )
}

/**
 * The folder `checkout` runs OpenAgent from: the build its pointer names, once that build is whole
 * and newer than the checkout's own commit; the checkout itself otherwise. A checkout a person
 * pulled and built by hand past the build runs as they left it.
 */
export async function runningFolder(checkout: string): Promise<string> {
  const commit = await pointedBuild(checkout).catch(() => undefined)
  if (commit === undefined) return checkout
  const folder = buildFolder(await buildsOf(checkout), commit)
  if (!existsSync(join(folder, READY_MARK))) return checkout
  const own = await headOf(checkout).catch(() => undefined)
  return own !== undefined && (await isAncestor(checkout, own, commit)) ? folder : checkout
}

export interface CheckoutSourceOptions {
  /** The checkout OpenAgent was started from: the one that points at the build to run. */
  home: string
  /** The folder the running code is in: the checkout, or the build it points at. */
  running: string
  /** How a build's commands run. */
  exec?: Exec
  /** The commands that install and build a checkout: pnpm's, as the repository says. */
  commands?: readonly (readonly [string, readonly string[]])[]
}

/** How a checkout is installed and built: as AGENTS.md says, the lockfile as it is. */
export const BUILD_COMMANDS: readonly (readonly [string, readonly string[]])[] = [
  ['pnpm', ['install', '--frozen-lockfile']],
  ['pnpm', ['build']],
]

/** A commit as a caller names it: a full or short hash, never an option git would take. */
const COMMIT = /^[0-9a-f]{7,64}$/

/** What `git name-rev` says of a commit of origin's main, the name a person reads in it. */
const ON_MAIN = new RegExp(`^remotes/origin/(${MAIN}(?:~\\d+)?)$`)

/** Each of `commits` by its place under origin's main, `main` or `main~3`; none for one main does not hold. */
async function namesOf(checkout: string, commits: string[]): Promise<(string | undefined)[]> {
  if (commits.length === 0) return []
  const out = await git(checkout, ['name-rev', '--name-only', `--refs=refs/remotes/origin/${MAIN}`, ...commits]).catch(() => '')
  return out.split('\n').map(said => ON_MAIN.exec(said)?.[1])
}

/**
 * The updates of a git checkout: origin's main, each commit of it built in a folder of its own, a
 * worktree of the same repository in this user's state folder.
 */
export function checkoutSource(opts: CheckoutSourceOptions): UpdateSource {
  const exec = opts.exec ?? execLogged
  const commands = opts.commands ?? BUILD_COMMANDS
  /** The repository on GitHub, as its pages are addressed: none when origin is elsewhere. */
  const repo = async (): Promise<string | undefined> => {
    const address = addressOfRemote((await originUrl(opts.home)) ?? '')
    return address?.startsWith('github.com/') ? `https://${address}` : undefined
  }
  /** The commits `range` names, newest first, read as a list says them. */
  const log = async (range: string, max: number): Promise<UpdateChange[]> => {
    const out = await git(opts.home, ['log', '--format=%H%x1f%s%x1f%cI', `--max-count=${max}`, range]).catch(() => '')
    const at = await repo()
    const commits = out
      .split('\n')
      .filter(line => line !== '')
      .map(line => line.split('\x1f'))
    const names = await namesOf(opts.home, commits.map(([id = '']) => id))
    return commits.map(([id = '', title = '', when = ''], index) => {
      const name = names[index]
      return { id, ...(name !== undefined ? { name } : {}), title, ...(when ? { at: new Date(when).toISOString() } : {}), ...(at !== undefined ? { url: changeUrl(at, id, title) } : {}) }
    })
  }
  return {
    from: 'main',
    running: () => headOf(opts.running),
    async newest() {
      await git(opts.home, ['fetch', '--quiet', 'origin', MAIN]).catch((err: unknown) => {
        throw new Error(`Could not look at origin’s main: ${errorMessage(err)}`)
      })
      const to = await git(opts.home, ['rev-parse', `refs/remotes/origin/${MAIN}`])
      // What runs lacks none of main's commits when it runs main, or main and commits of its own past it.
      const behind = Number(await git(opts.home, ['rev-list', '--count', `${await headOf(opts.running)}..${to}`]))
      // The launcher starts a checkout with commits of its own as it is, whatever is built (`runningFolder`).
      return { to, behind, diverged: !(await isAncestor(opts.home, await headOf(opts.home), to)) }
    },
    async folder(to) {
      return buildFolder(await buildsOf(opts.home), to)
    },
    prepare: (to, folder, logFile) => build(opts.home, folder, to, logFile, commands, exec),
    pointAt: to => pointAt(opts.home, to),
    async drop(keep) {
      const builds = await buildsOf(opts.home)
      for (const entry of await readdir(builds).catch(() => [])) {
        const commit = entry.replace(/\.log$/, '')
        if (keep.includes(commit) || !/^[0-9a-f]{40,64}$/.test(commit)) continue
        if (entry.endsWith('.log')) await rm(join(builds, entry), { force: true })
        else await dropFolder(opts.home, join(builds, entry))
      }
    },
    changes: (from, to, max) => (COMMIT.test(from) && COMMIT.test(to) ? log(`${from}..${to}`, max) : Promise.resolve([])),
    recent: (to, max) => (COMMIT.test(to) ? log(to, max) : Promise.resolve([])),
    async all(from, to) {
      const at = await repo()
      if (at === undefined) return undefined
      return from !== undefined && to !== undefined ? `${at}/compare/${from}...${to}` : `${at}/commits/${MAIN}`
    },
    async page(id) {
      const at = await repo()
      return at !== undefined && COMMIT.test(id) ? `${at}/commit/${id}` : undefined
    },
  }
}

/**
 * Install and build `commit` in `folder`, a worktree of the repository made afresh: a folder an
 * earlier build left half-made goes first. One that fails goes too, its log kept beside it.
 */
async function build(home: string, folder: string, commit: string, logFile: string, commands: CheckoutSourceOptions['commands'] & {}, exec: Exec): Promise<void> {
  await dropFolder(home, folder)
  await mkdir(dirname(folder), { recursive: true })
  await writeFile(logFile, '')
  try {
    await git(home, ['worktree', 'add', '--force', '--detach', folder, commit])
    for (const [command, args] of commands) await exec(command, [...args], folder, logFile)
  } catch (err) {
    await dropFolder(home, folder)
    throw new Error(`The build of ${short(commit)} failed: ${errorMessage(err)}`)
  }
}

/** A build's folder gone, and the repository's note of it as a worktree with it. */
async function dropFolder(home: string, folder: string): Promise<void> {
  await rm(folder, { recursive: true, force: true })
  await git(home, ['worktree', 'prune']).catch(() => {})
}
