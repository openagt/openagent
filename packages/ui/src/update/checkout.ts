import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { addressOfRemote, originUrl } from '@openagt/git'
import { errorMessage } from '../error-message.js'
import { unusedOf } from './in-use.js'
import { READY_MARK, changeUrl, commitUrl, execLogged, short, type Exec, type UpdateChange, type UpdateSource } from './source.js'

/**
 * OpenAgent run from a git checkout of its repository (#2452), rather than installed from npm: the
 * checkout a person cloned and built once, which the `openagent` command and the computer's service
 * start. An update never builds there, nor anywhere the running server serves from: each commit of
 * main is built in a folder of its own, a worktree of the same repository kept in this user's
 * state folder, and the checkout runs the build its pointer names from then on (`launcher.ts`).
 *
 * Its owner may have it follow another branch of origin instead (#2855), such as a pull request's
 * to try it: its commits are built and run the same way, its build run even where it lacks the
 * checkout's own commit, until main is followed again.
 */

/** The branch an update follows unless the owner picked another: origin's main. */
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

/** The file `name` in `checkout`'s own git folder, so another worktree of the repository keeps its own. */
async function ownGitFile(checkout: string, name: string): Promise<string> {
  return join(await git(checkout, ['rev-parse', '--path-format=absolute', '--git-dir']), name)
}

/** The file naming the build `checkout` runs, its commit alone: as every launcher reads it, the older ones too. */
const POINTER = 'openagent-build'

/** The file naming the branch other than main a build is of, with that build's commit: one whose commit is not the pointer's says nothing. */
const POINTED_BRANCH = 'openagent-build-branch'

/** The file naming the branch of origin `checkout` follows; none while it follows main. */
const FOLLOWED = 'openagent-branch'

/** A branch's name as a caller gives it: never an option git would take, nor a pattern. */
const BRANCH = /^[\w.][\w./-]*$/

/** The build `checkout` runs, when an update built one: its commit, and the branch other than main it is of. None when it runs its own code. */
export async function pointedBuild(checkout: string): Promise<{ commit: string; branch?: string } | undefined> {
  const commit = (await readFile(await ownGitFile(checkout, POINTER), 'utf8').catch(() => '')).trim()
  if (!/^[0-9a-f]{40,64}$/.test(commit)) return undefined
  const [of = '', branch = ''] = (await readFile(await ownGitFile(checkout, POINTED_BRANCH), 'utf8').catch(() => '')).split('\n').map(line => line.trim())
  return of === commit && BRANCH.test(branch) && branch !== MAIN ? { commit, branch } : { commit }
}

/** A file in `checkout`'s own git folder written whole, so a start never reads half of it. */
async function writeWhole(checkout: string, name: string, text: string): Promise<void> {
  const file = await ownGitFile(checkout, name)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(`${file}.new`, text)
  await rename(`${file}.new`, file)
}

/** `checkout` runs the build of `commit`, of `branch`, from its next start on: the branch said before the pointer moves, as it names its commit. */
export async function pointAt(checkout: string, commit: string, branch: string = MAIN): Promise<void> {
  if (branch !== MAIN) await writeWhole(checkout, POINTED_BRANCH, `${commit}\n${branch}\n`)
  await writeWhole(checkout, POINTER, `${commit}\n`)
  if (branch === MAIN) await rm(await ownGitFile(checkout, POINTED_BRANCH), { force: true })
}

/** The branch of origin `checkout` follows: main, unless its owner picked another. */
export async function followedBranch(checkout: string): Promise<string> {
  const said = (await readFile(await ownGitFile(checkout, FOLLOWED), 'utf8').catch(() => '')).trim()
  return BRANCH.test(said) ? said : MAIN
}

/** Fetch origin's `branch` into its remote-tracking ref, forced: a pull request's branch is pushed over. Rejects, saying why, when origin has no such branch. */
async function fetchBranch(checkout: string, branch: string): Promise<void> {
  await git(checkout, ['fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]).catch((err: unknown) => {
    const why = errorMessage(err)
    throw new Error(/couldn't find remote ref/i.test(why) ? `Origin has no branch ${branch}.` : `Could not look at origin’s ${branch}: ${why}`)
  })
}

/** `checkout` follows `branch` of origin from its next look on, main by no file. Rejects, saying why, for a name that is no branch's, or one origin lacks. */
export async function follow(checkout: string, branch: string): Promise<void> {
  if (branch === MAIN) return rm(await ownGitFile(checkout, FOLLOWED), { force: true })
  if (!BRANCH.test(branch) || (await git(checkout, ['check-ref-format', `refs/heads/${branch}`]).then(() => false, () => true))) throw new Error(`“${branch}” is not a valid branch name.`)
  await fetchBranch(checkout, branch)
  await writeWhole(checkout, FOLLOWED, `${branch}\n`)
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
 * pulled and built by hand past the build runs as they left it. The build of a branch the owner
 * picked runs whatever the checkout holds: a pull request's branch lacks main's newer commits.
 */
export async function runningFolder(checkout: string): Promise<string> {
  const pointed = await pointedBuild(checkout).catch(() => undefined)
  if (pointed === undefined) return checkout
  const folder = buildFolder(await buildsOf(checkout), pointed.commit)
  if (!existsSync(join(folder, READY_MARK))) return checkout
  if (pointed.branch !== undefined) return folder
  const own = await headOf(checkout).catch(() => undefined)
  return own !== undefined && (await isAncestor(checkout, own, pointed.commit)) ? folder : checkout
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
  /** The launcher runs the build of a branch the owner picked whatever the checkout holds (`LAUNCHER_BRANCHES_ENV`): an older one runs it only where it holds the checkout's commit. */
  launcherRunsBranches?: boolean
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
 * The updates of a git checkout: origin's main, or the branch its owner picked, each commit of it
 * built in a folder of its own, a worktree of the same repository in this user's state folder.
 */
export function checkoutSource(opts: CheckoutSourceOptions): UpdateSource {
  const exec = opts.exec ?? execLogged
  const commands = opts.commands ?? BUILD_COMMANDS
  /** The repository on GitHub, as its pages are addressed: none when origin is elsewhere. */
  const repo = async (): Promise<string | undefined> => {
    const address = addressOfRemote((await originUrl(opts.home)) ?? '')
    return address?.startsWith('github.com/') ? `https://${address}` : undefined
  }
  /** Each of `commits` by its place under main; none while another branch is followed, whose name is too long to name a commit by. */
  const names = async (commits: string[]): Promise<(string | undefined)[]> => ((await followedBranch(opts.home)) === MAIN ? namesOf(opts.home, commits) : [])
  /** The commits `range` names, newest first, read as a list says them. */
  const log = async (range: string, max: number): Promise<UpdateChange[]> => {
    const out = await git(opts.home, ['log', '--format=%H%x1f%s%x1f%cI', `--max-count=${max}`, range]).catch(() => '')
    const at = await repo()
    const commits = out
      .split('\n')
      .filter(line => line !== '')
      .map(line => line.split('\x1f'))
    const named = await names(commits.map(([id = '']) => id))
    return commits.map(([id = '', title = '', when = ''], index) => {
      const name = named[index]
      return { id, ...(name !== undefined ? { name } : {}), title, ...(when ? { at: new Date(when).toISOString() } : {}), ...(at !== undefined ? { url: changeUrl(at, id, title), commitUrl: commitUrl(at, id) } : {}) }
    })
  }
  return {
    from: 'checkout',
    running: () => headOf(opts.running),
    branch: () => followedBranch(opts.home),
    name: async id => (await names([id]))[0],
    follow: branch => follow(opts.home, branch),
    async newest() {
      const branch = await followedBranch(opts.home)
      await fetchBranch(opts.home, branch)
      const to = await git(opts.home, ['rev-parse', `refs/remotes/origin/${branch}`])
      // What runs lacks none of the branch's commits when it runs the branch, or the branch and commits of its own past it.
      const behind = Number(await git(opts.home, ['rev-list', '--count', `${await headOf(opts.running)}..${to}`]))
      // The launcher starts a checkout with commits of its own as it is, whatever is built (`runningFolder`), but
      // for a branch the owner picked, when it is new enough to: an older one would start the checkout again at each look.
      const runsAnyway = branch !== MAIN && opts.launcherRunsBranches === true
      return { to, behind, diverged: !runsAnyway && !(await isAncestor(opts.home, await headOf(opts.home), to)) }
    },
    async folder(to) {
      return buildFolder(await buildsOf(opts.home), to)
    },
    prepare: (to, folder, logFile) => build(opts.home, folder, to, logFile, commands, exec),
    pointAt: async to => pointAt(opts.home, to, await followedBranch(opts.home)),
    async drop(keep) {
      const builds = await buildsOf(opts.home)
      const commits = new Set((await readdir(builds).catch(() => [])).map(entry => entry.replace(/\.log$/, '')))
      const old = [...commits].filter(commit => !keep.includes(commit) && /^[0-9a-f]{40,64}$/.test(commit))
      for (const folder of await unusedOf(old.map(commit => buildFolder(builds, commit)))) {
        await rm(`${folder}.log`, { force: true })
        await dropFolder(opts.home, folder)
      }
    },
    changes: (from, to, max) => (COMMIT.test(from) && COMMIT.test(to) ? log(`${from}..${to}`, max) : Promise.resolve([])),
    recent: (to, max) => (COMMIT.test(to) ? log(to, max) : Promise.resolve([])),
    async all(from, to) {
      const at = await repo()
      if (at === undefined) return undefined
      return from !== undefined && to !== undefined ? `${at}/compare/${from}...${to}` : `${at}/commits/${await followedBranch(opts.home)}`
    },
    async page(id) {
      const at = await repo()
      return at !== undefined && COMMIT.test(id) ? commitUrl(at, id) : undefined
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
