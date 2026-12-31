import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'

/**
 * Where an OpenAgent's updates come from, chosen by how it is installed: a git checkout follows
 * GitHub main, or another branch its owner picked (`checkout.ts`, #2855); an install from npm
 * follows npm's releases (`release.ts`). Either way an update is made ready in a folder of its own,
 * beside the one that runs, never in it; then OpenAgent points at it, and its launcher starts it
 * again into it (`launcher.ts`, `updater.ts`).
 */

/** What an OpenAgent's updates follow: a branch of GitHub, for a git checkout; npm's releases, for an install from npm. */
export type UpdateFrom = 'checkout' | 'npm'

/** One update as a list says it: a commit of main, or a release. */
export interface UpdateChange {
  /** The commit's hash, or the release's version. */
  id: string
  /** A commit of main by its place under main's newest, as a person names it: `main`, `main~3`. None for a release, a commit main does not hold, or one of another branch. */
  name?: string
  /** What it brought: the commit's title, or the title of the commit the release was made from. */
  title?: string
  /** When it landed on main, or was released (ISO). */
  at?: string
  /** Where it is read: its pull request, else its commit. */
  url?: string
  /** The commit's own page on GitHub; none for a release. */
  commitUrl?: string
}

/** The newest update out: `to`, `behind` updates past what runs; none past it is 0. */
export interface Newest {
  to: string
  behind: number
  /** What OpenAgent was installed as has changes of its own that `to` lacks: its launcher starts it as it is, never `to`. */
  diverged?: boolean
}

export interface UpdateSource {
  from: UpdateFrom
  /** The branch of origin a checkout follows: `main`, unless its owner picked another. None for npm's releases. */
  branch?(): Promise<string>
  /** A checkout follows `branch` of origin from its next look on; rejects, saying why, when origin has no such branch. */
  follow?(branch: string): Promise<void>
  /** What runs: the commit, or the version. */
  running(): Promise<string>
  /** What a person names the commit `id` by: its place under main's newest as of the last look, `main` or `main~3`; none for one main does not hold, or while another branch is followed. A release has its version. */
  name?(id: string): Promise<string | undefined>
  /** The newest out; rejects, saying why, when it cannot be looked at. */
  newest(): Promise<Newest>
  /** The folder `to` is made ready in. Ready once it holds {@link READY_MARK}. */
  folder(to: string): Promise<string>
  /** Make `to` ready in `folder`, its commands' output appended to `logFile`; a failure leaves no folder, and says what failed. */
  prepare(to: string, folder: string, logFile: string): Promise<void>
  /** OpenAgent runs `to` from its next start on. */
  pointAt(to: string): Promise<void>
  /** Every folder made ready but those of `keep` and those a process runs from (`in-use.ts`), gone. */
  drop(keep: readonly string[]): Promise<void>
  /** The updates from `from` (not in it) to `to`, newest first, at most `max`; none when either is unknown. */
  changes(from: string, to: string, max: number): Promise<UpdateChange[]>
  /** The last updates up to `to`, it first, at most `max`. */
  recent(to: string, max: number): Promise<UpdateChange[]>
  /** Where every update is read: those from `from` to `to` when both are given; else all of them, the newest first (main's commits, npm's releases). */
  all(from?: string, to?: string): Promise<string | undefined>
  /** Where `id` itself is read: a commit's page on GitHub; a release among npm's releases. */
  page(id: string): Promise<string | undefined>
}

/** The file a folder gets once it is made ready in full: only a folder with it is ever run. */
export const READY_MARK = '.openagent-built'

/** A commit or a version as a person reads it: a hash's first 7, a version whole. */
export function short(id: string): string {
  return /^[0-9a-f]{8,}$/.test(id) ? id.slice(0, 7) : id
}

/** The pull request a squash merge's title names last: "Fix it (#2630) (#2632)" is #2632's. */
const PULL = /\(#(\d+)\)\s*$/

/** The page of the commit `hash` of the GitHub repository at `repo` (`https://github.com/o/r`). */
export function commitUrl(repo: string, hash: string): string {
  return `${repo}/commit/${hash}`
}

/** Where the commit `hash` of the GitHub repository at `repo` is read: its pull request when its title names one, else its page. */
export function changeUrl(repo: string, hash: string, title: string): string {
  const pull = PULL.exec(title)?.[1]
  return pull !== undefined ? `${repo}/pull/${pull}` : commitUrl(repo, hash)
}

/** Run a command in `cwd`, its output appended to `log`; rejects when it fails. */
export type Exec = (command: string, args: string[], cwd: string, log: string) => Promise<void>

/** How long one command of an update may take. */
const COMMAND_MS = 20 * 60_000

/** A command run with its output appended to `log`: rejected with its exit when it fails, or when it outlasts {@link COMMAND_MS}. */
export const execLogged: Exec = (command, args, cwd, log) =>
  new Promise((resolve, reject) => {
    const fd = openSync(log, 'a')
    const child = spawn(command, args, { cwd, stdio: ['ignore', fd, fd], env: process.env })
    // Not `spawn`'s own `timeout`: for a command that is not there, Node 22 keeps its timer, and this process with it.
    const late = setTimeout(() => child.kill(), COMMAND_MS).unref()
    closeSync(fd)
    const said = `\`${[command, ...args].join(' ')}\``
    child.once('error', (err: NodeJS.ErrnoException) => reject(new Error(err.code === 'ENOENT' ? `\`${command}\` is not on this computer. Install it, then update again.` : `${said} could not run: ${err.message}`)))
    child.once('exit', () => clearTimeout(late))
    child.once('exit', (code, signal) => (code === 0 ? resolve() : reject(new Error(`${said} ${signal ? `was ended by ${signal}` : `exited with code ${code}`}`))))
  })
