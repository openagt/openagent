import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { GitRunner } from './origin.js'

/**
 * git's answers that stay the same while the files they are read from do (#2493): which branch a
 * checkout is on, where its origin is, origin's default branch. Every read of a page asks the same
 * few questions of the same folders, each list of runs once per checkout, and every git started
 * holds the daemon while it forks, so the reads a page asks at once waited on each other's forks.
 * Each answer is kept under the stamp of the files git reads it from, and asked again once one of
 * them changed: git writes each of them anew (a lock file renamed over it), so a change is a new
 * file there.
 */

/** Where the repository whose top folder is a folder keeps what git reads of it. */
export interface GitFolders {
  /** Its own git folder: `.git` for a main checkout, the one under the main checkout's `.git/worktrees/` for a linked one. */
  own: string
  /** The folder its worktrees share, where the config, the refs and the objects are: the main checkout's `.git`. */
  common: string
}

/**
 * The git folders of the repository whose top folder is `cwd`, read off its `.git` as git reads it.
 * None for a folder with no `.git` of its own: one inside a repository, or none.
 */
export async function gitFoldersOf(cwd: string): Promise<GitFolders | undefined> {
  try {
    const dotGit = join(cwd, '.git')
    if ((await stat(dotGit)).isDirectory()) return { own: dotGit, common: dotGit }
    const gitDir = /^gitdir:\s*(.+)$/m.exec(await readFile(dotGit, 'utf8'))?.[1]?.trim()
    if (!gitDir) return undefined
    const own = resolve(cwd, gitDir)
    const common = (await readFile(join(own, 'commondir'), 'utf8').catch(() => undefined))?.trim()
    return { own, common: common ? resolve(own, common) : own }
  } catch {
    return undefined
  }
}

/** Where a ref may be written in a repository's common folder: its own file, the packed refs, or a reftable. */
export function refFiles(common: string, ref: string): string[] {
  return [join(common, ref), join(common, 'packed-refs'), join(common, 'reftable', 'tables.list')]
}

/**
 * The files as they are now: each one's place, inode, time written and size; a missing one as
 * missing. A folder by its inode alone: git writes in a `.git` folder all the time (its index, its
 * locks), which says nothing of the files an answer is read from.
 */
async function stampOf(files: readonly string[]): Promise<string> {
  const lines = await Promise.all(
    files.map(file =>
      stat(file).then(
        found => (found.isDirectory() ? `${file} ${found.ino}/` : `${file} ${found.ino} ${found.mtimeMs} ${found.size}`),
        () => `${file} -`,
      ),
    ),
  )
  return lines.join('\n')
}

/** The answers kept, per runner: a test's runner of its own is never answered with another's. */
const kept = new WeakMap<GitRunner, Map<string, { stamp: string; answer: Promise<string> }>>()

/**
 * What `git` answers to `args` in `cwd`, the top folder of a repository, asked again only once one
 * of the files `files` names in its git folders (or its `.git` itself) changed. A folder in no
 * repository (the sessions' home) is answered as none while no `.git` is made in it or above it.
 * Asked each time in a folder inside a repository with no `.git` of its own, where nothing says
 * what git would read. Answers being asked are
 * shared. git's own refusal is an answer too (no such remote, no such ref) and is kept; a git that
 * did not run, or did not end in time, is asked again.
 */
export async function keptGit(git: GitRunner, args: string[], cwd: string, files: (folders: GitFolders) => string[]): Promise<string> {
  const folders = await gitFoldersOf(cwd)
  const stamp = folders ? await stampOf([join(cwd, '.git'), join(folders.own, 'commondir'), ...files(folders)]) : await outsideRepositories(cwd)
  if (stamp === undefined) return git(args, cwd)
  let answers = kept.get(git)
  if (!answers) kept.set(git, (answers = new Map()))
  const key = `${cwd}\0${args.join('\0')}`
  const known = answers.get(key)
  if (known?.stamp === stamp) return known.answer
  const answer = git(args, cwd)
  const entry = { stamp, answer }
  answers.set(key, entry)
  answer.catch((err: unknown) => {
    if (!gitSaid(err) && answers.get(key) === entry) answers.delete(key)
  })
  return answer
}

/**
 * The stamp of a folder that is in no repository: no `.git` in it or in a folder above it, which git
 * looks for. None for a folder inside one.
 */
async function outsideRepositories(cwd: string): Promise<string | undefined> {
  const folders: string[] = []
  for (let at = resolve(cwd); ; at = dirname(at)) {
    folders.push(join(at, '.git'))
    if (dirname(at) === at) break
  }
  const stamp = await stampOf(folders)
  return stamp.split('\n').every(line => line.endsWith(' -')) ? `${cwd} outside\n${stamp}` : undefined
}

/** Whether a failed run of git is git's own answer: it ran and ended with a status of its own, not killed. */
function gitSaid(err: unknown): boolean {
  const failed = err as { code?: unknown; killed?: unknown } | null
  return typeof failed?.code === 'number' && failed.killed !== true
}

/**
 * The repository whose top folder is `cwd` as a read of its branches sees it: its checkout's HEAD
 * and index, its config (its remotes), and every ref, loose (each folder of `refs/`, which git
 * writes a ref into anew), packed or in a reftable. A file of its work tree changed and not yet
 * staged is not seen. None for a folder with no `.git` of its own.
 */
export async function repositoryStamp(cwd: string): Promise<string | undefined> {
  const folders = await gitFoldersOf(cwd)
  if (!folders) return undefined
  const files = await stampOf([join(cwd, '.git'), join(folders.own, 'HEAD'), join(folders.own, 'index'), join(folders.common, 'config'), join(folders.common, 'packed-refs'), join(folders.common, 'reftable', 'tables.list')])
  return `${files}\n${await foldersWritten(join(folders.common, 'refs'))}`
}

/**
 * The checkout whose top folder is `cwd` as it stands by itself: its HEAD, its index, and the log of
 * where its HEAD was, which a commit made in it adds to. Not the refs, which it shares with the
 * repository's other checkouts ({@link repositoryStamp}), nor a file changed and not yet staged.
 * None for a folder with no `.git` of its own.
 */
export async function checkoutStamp(cwd: string): Promise<string | undefined> {
  const folders = await gitFoldersOf(cwd)
  return folders && stampOf([join(cwd, '.git'), join(folders.own, 'HEAD'), join(folders.own, 'index'), join(folders.own, 'logs', 'HEAD')])
}

/** Each folder under `dir`, `dir` among them, by when an entry in it was last made, renamed or removed. */
async function foldersWritten(dir: string): Promise<string> {
  const [found, entries] = await Promise.all([stat(dir).catch(() => undefined), readdir(dir, { withFileTypes: true }).catch(() => [])])
  const under = await Promise.all(entries.filter(entry => entry.isDirectory()).map(entry => foldersWritten(join(dir, entry.name))))
  return [`${dir} ${found ? `${found.ino} ${found.mtimeMs}` : '-'}`, ...under].join('\n')
}
