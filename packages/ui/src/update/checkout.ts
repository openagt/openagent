import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

/**
 * OpenAgent run from a git checkout of its repository (#2452), rather than installed from npm: the
 * checkout a person cloned and built once, which the `openagent` command and the machine's service
 * start. An update never builds there, nor anywhere the running server serves from: each commit of
 * main is built in a folder of its own, a worktree of the same repository kept in this user's
 * state folder, and the checkout runs the build its pointer names from then on (`launcher.ts`).
 */

/** The branch an update follows: origin's main. */
export const MAIN = 'main'

/** The file a build folder gets once it installed and built in full: only a folder with it is ever run. */
export const BUILT_MARK = '.openagent-built'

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
  const state = env['XDG_STATE_HOME'] || join(env['HOME'] || homedir(), '.local', 'state')
  return join(state, 'openagent', 'builds', createHash('sha256').update(repository).digest('hex').slice(0, 12))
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
  if (!existsSync(join(folder, BUILT_MARK))) return checkout
  const own = await headOf(checkout).catch(() => undefined)
  return own !== undefined && (await isAncestor(checkout, own, commit)) ? folder : checkout
}
