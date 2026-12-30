import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isWorktreeRoot, nodeGitRunner, type GitRunner } from '@openagt/git'
import { holdsWork } from './commands.js'

// What of a session's folder an install or a build makes again.

/** The folders package managers and build tools write, by name. */
const BUILT = new Set(['node_modules', 'dist', 'build', 'target', 'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vite', '.parcel-cache'])

/** The file a tool puts in a folder to say it is a cache (https://bford.info/cachedir): Cargo's `target`, a virtual environment of uv's. */
const CACHE_TAG = 'CACHEDIR.TAG'

/** How deep repositories are looked for: a session's folder holds copies of repos, and a copy the worktrees its agent made (`<copy>/.branches/<name>`). */
const DEPTH = 5

/** The repositories in a folder, itself one or not, and the `node_modules` in it that are in none. */
interface Found {
  repos: string[]
  loose: string[]
}

async function lookIn(dir: string, git: GitRunner, depth: number, inRepo: boolean, found: Found): Promise<Found> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const isRepo = entries.some(entry => entry.name === '.git') && (await isWorktreeRoot(dir, git))
  if (isRepo) found.repos.push(dir)
  for (const entry of entries) {
    // A link is no folder of the session's, whatever it points to.
    if (!entry.isDirectory() || entry.name === '.git') continue
    if (entry.name !== 'node_modules') {
      if (depth > 0) await lookIn(join(dir, entry.name), git, depth - 1, inRepo || isRepo, found)
    } else if (!inRepo && !isRepo) found.loose.push(join(dir, entry.name))
  }
  return found
}

/** The folders of the repository at `repo` that git ignores whole, holding no file it tracks, that are build output by their name or by the tool that made them. */
async function builtIn(repo: string, git: GitRunner): Promise<string[]> {
  const listed = await git(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], repo).catch(() => '')
  const folders = listed.split('\0').flatMap(path => (path.endsWith('/') ? [join(repo, path.slice(0, -1))] : []))
  const built = await Promise.all(folders.map(async folder => BUILT.has(basename(folder)) || (await stat(join(folder, CACHE_TAG)).then(tag => tag.isFile(), () => false))))
  return folders.filter((_, at) => built[at])
}

/** When git's index of the repository at `repo` was last written: a commit, a checkout or an add. */
async function lastUsed(repo: string, git: GitRunner): Promise<number> {
  const index = await git(['rev-parse', '--path-format=absolute', '--git-path', 'index'], repo).then(out => out.trim(), () => '')
  return stat(index).then(found => found.mtimeMs, () => 0)
}

/**
 * The folders in `folder` that an install or a build makes again, none written in for `days` days: what git ignores
 * there and is named as such a folder, or says it is a cache; outside a repository, or in one git cannot read,
 * `node_modules` alone. Nothing of a repository worked in by hand since, nor a folder that holds a repository.
 */
export async function rebuildableIn(folder: string, days: number, now: number = Date.now(), git: GitRunner = nodeGitRunner()): Promise<string[]> {
  const { repos, loose } = await lookIn(folder, git, DEPTH, false, { repos: [], loose: [] })
  const since = now - days * 24 * 60 * 60_000
  const built = await Promise.all(repos.map(async repo => ((await lastUsed(repo, git)) > since ? [] : builtIn(repo, git))))
  const rebuildable: string[] = []
  for (const path of [...new Set([...built.flat(), ...loose])]) if (!(await holdsWork(path, days))) rebuildable.push(path)
  return rebuildable
}
