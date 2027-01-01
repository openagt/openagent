import { basename, join } from 'node:path'
import { keptGit } from './git-kept.js'
import { addressOfRemote, spellingOfRemote } from './repository-address.js'
import { nodeGitRunner, type GitRunner } from './run.js'

/**
 * The address of the repository in a folder, as git says its `origin` remote is
 * (`repository-address.ts` reads an address without git, for browser-side code too), and the
 * project's name that comes of it: what a project's `remote` is, one rule for every package to name a
 * repository by.
 */

/**
 * Where the repository at `cwd` fetches from and pushes to, as its `origin` remote was given; none
 * when it has no `origin`. Asked of git once while the repository's config stays as it is
 * (`git-kept.ts`): every read of a page names its projects by it. A worktree's config is its main
 * checkout's.
 */
export async function originUrl(cwd: string, git: GitRunner = nodeGitRunner()): Promise<string | undefined> {
  return keptGit(git, ['remote', 'get-url', 'origin'], cwd, folders => [join(folders.common, 'config')]).then(
    out => out.trim() || undefined,
    () => undefined,
  )
}

/**
 * The names of the remotes of the repository at `cwd`; none for a folder that is no repository.
 * Asked of git once while the repository's config stays as it is (`git-kept.ts`): a session's page asks
 * it of its project for several of its parts at once.
 */
export async function remoteNames(cwd: string, git: GitRunner = nodeGitRunner()): Promise<string[]> {
  return keptGit(git, ['remote'], cwd, folders => [join(folders.common, 'config')]).then(
    out => out.split('\n').flatMap(line => (line.trim() ? [line.trim()] : [])),
    () => [],
  )
}

/**
 * The address of the repository at `cwd`: its `origin` remote, the one every push goes to. A
 * project with no `origin`, or one that is a folder on this disk, has none and runs on this
 * computer only.
 */
export async function repositoryAddress(cwd: string, git: GitRunner = nodeGitRunner()): Promise<string | undefined> {
  const url = await originUrl(cwd, git)
  return url === undefined ? undefined : addressOfRemote(url)
}

/**
 * A project's name: its repository's, the last part of its address in the letters `origin` writes
 * it with, so the project reads the same on every computer whatever its folder there is called.
 * A project with no address is its folder's.
 */
export async function projectNameOf(cwd: string, git: GitRunner = nodeGitRunner()): Promise<string> {
  return (await repositorySpelling(cwd, git))?.split('/').at(-1) ?? basename(cwd)
}

/** The same address in the letters the `origin` remote is written with: see {@link spellingOfRemote}. */
export async function repositorySpelling(cwd: string, git: GitRunner = nodeGitRunner()): Promise<string | undefined> {
  const url = await originUrl(cwd, git)
  return url === undefined ? undefined : spellingOfRemote(url)
}
