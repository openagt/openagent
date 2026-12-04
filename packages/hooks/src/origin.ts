import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { ProjectRef } from './project.js'
import { addressOfRemote, spellingOfRemote } from './repository-address.js'

/**
 * The address of the repository in a folder, as git says its `origin` remote is
 * (`repository-address.ts` reads an address without git, for browser-side code too), and the
 * project's name that comes of it: what a project's `remote` ({@link ProjectRef}) is, the kernel's
 * one rule for every module to name a repository by.
 */

/** Runs `git` in `cwd`, resolving its stdout; rejects on a non-zero exit. git-branches' runner is one. */
export type GitRunner = (args: string[], cwd: string) => Promise<string>

/** A read of git's, bounded as git-branches bounds one: the default runner of the reads below. */
const readGit: GitRunner = (args, cwd) =>
  new Promise((resolve, reject) => execFile('git', args, { cwd, timeout: 10_000 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout)))))

/** Where the repository at `cwd` fetches from and pushes to, as its `origin` remote was given; none when it has no `origin`. */
export async function originUrl(cwd: string, git: GitRunner = readGit): Promise<string | undefined> {
  // A runner of the caller's own (a test's) is asked each time.
  return git === readGit ? keptOriginUrl(cwd, git) : askOrigin(cwd, git)
}

/**
 * {@link originUrl}, asked of git once for as long as the repository's config stays as it is: every
 * read of a page names its projects by it, and each git started holds the daemon while it forks.
 */
export async function keptOriginUrl(cwd: string, git: GitRunner = readGit): Promise<string | undefined> {
  const stamp = await configStamp(cwd)
  if (stamp === undefined) return askOrigin(cwd, git)
  const known = origins.get(cwd)
  if (known?.stamp === stamp) return known.url
  const url = askOrigin(cwd, git)
  origins.set(cwd, { stamp, url })
  return url
}

function askOrigin(cwd: string, git: GitRunner): Promise<string | undefined> {
  return git(['remote', 'get-url', 'origin'], cwd).then(
    out => out.trim() || undefined,
    () => undefined,
  )
}

/** What git said each folder's `origin` is, under the stamp of the config it was read from ({@link configStamp}). */
const origins = new Map<string, { stamp: string; url: Promise<string | undefined> }>()

/**
 * The config file of the repository whose top folder is `cwd`, as it is now (where it is, when it
 * was written, its size): a remote changed, added or taken off changes it. That of a worktree is
 * its main checkout's, which its `.git` file leads to. None for a folder with no `.git` of its own
 * (one inside a repository, one that is none): git is asked each time there.
 */
async function configStamp(cwd: string): Promise<string | undefined> {
  try {
    const dotGit = join(cwd, '.git')
    let config = join(dotGit, 'config')
    if (!(await stat(dotGit)).isDirectory()) {
      const gitDir = /^gitdir:\s*(.+)$/m.exec(await readFile(dotGit, 'utf8'))?.[1]?.trim()
      if (!gitDir) return undefined
      const dir = resolve(cwd, gitDir)
      const common = (await readFile(join(dir, 'commondir'), 'utf8').catch(() => undefined))?.trim()
      config = join(common ? resolve(dir, common) : dir, 'config')
    }
    const written = await stat(config)
    return `${config}\n${written.mtimeMs}\n${written.size}`
  } catch {
    return undefined
  }
}

/**
 * The address of the repository at `cwd`: its `origin` remote, the one every push goes to. A
 * project with no `origin`, or one that is a folder on this disk, has none and runs on this
 * machine only.
 */
export async function repositoryAddress(cwd: string, git: GitRunner = readGit): Promise<string | undefined> {
  const url = await originUrl(cwd, git)
  return url === undefined ? undefined : addressOfRemote(url)
}

/**
 * A project's name: its repository's, the last part of its address in the letters `origin` writes
 * it with, so the project reads the same on every computer whatever its folder there is called.
 * A project with no address is its folder's.
 */
export async function projectNameOf(cwd: string, git: GitRunner = readGit): Promise<string> {
  return (await repositorySpelling(cwd, git))?.split('/').at(-1) ?? basename(cwd)
}

/** The same address in the letters the `origin` remote is written with: see {@link spellingOfRemote}. */
export async function repositorySpelling(cwd: string, git: GitRunner = readGit): Promise<string | undefined> {
  const url = await originUrl(cwd, git)
  return url === undefined ? undefined : spellingOfRemote(url)
}
