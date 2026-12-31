import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { GitRunner } from '@openagt/git'

// A skill's folder, fetched from its address on GitHub (#2847): the address of its `SKILL.md`
// (`…/blob/<branch>/<path>/SKILL.md`), of its folder (`…/tree/<branch>/<path>`), or of a
// repository that is one skill. Git fetches it, so a private repository works with the account the
// computer has there: one commit, no file's content but the folder's, nothing of it run. An address
// may name a commit in place of a branch, as GitHub's pages browsed at a commit do: fetched for an
// update (`latest`), it is the repository's default branch that is fetched (#2920).

/** A skill's folder in the stage: where it is, where it was fetched from, and its folder's name there. */
export interface FetchedFolder {
  dir: string
  /** Where it was fetched from; none for one pasted. */
  source?: FetchedSource
  /** The name of its folder where it came from: the skill's name where its `SKILL.md` names none. */
  named?: string
}

/** Where a skill's folder was fetched from. */
export interface FetchedSource {
  /** The address it follows: the one given, or with `latest` the default branch's in place of a commit's. */
  address: string
  /** The commit it was copied at. */
  commit: string
  /** The branch, tag or commit fetched, as a person names it (`main`). */
  ref: string
}

/** A GitHub address of a skill, read. */
export interface SkillAddress {
  /** The repository, as git fetches it: `https://github.com/<owner>/<repo>`. */
  repo: string
  /** Its name, the last word of {@link repo}. */
  name: string
  /** `blob`: the address of a `SKILL.md`; `tree`: of the folder that holds one; none: the repository, on its default branch. */
  kind?: 'blob' | 'tree'
  /** What follows `blob/` or `tree/`, word by word: the branch (whose name may hold slashes), tag or commit, then the path. */
  rest: string[]
}

/** The most files and bytes a skill's folder may hold: a skill is a text and a few files beside it, never a repository. */
export const MAX_SKILL_FILES = 200
export const MAX_SKILL_BYTES = 5 * 1024 * 1024

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const REPO = /^[A-Za-z0-9._-]+$/

/** An address read as a skill's on GitHub; none for anything else. */
export function parseSkillAddress(address: string): SkillAddress | undefined {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || (url.hostname !== 'github.com' && url.hostname !== 'www.github.com')) return undefined
  let parts: string[]
  try {
    parts = url.pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part))
  } catch {
    return undefined
  }
  const [owner, given, kind, ...rest] = parts
  const name = given?.replace(/\.git$/, '')
  if (owner === undefined || name === undefined || !OWNER.test(owner) || !REPO.test(name) || name === '.' || name === '..') return undefined
  const repo = `https://github.com/${owner}/${name}`
  if (kind === undefined) return { repo, name, rest: [] }
  if ((kind !== 'blob' && kind !== 'tree') || rest.length === 0 || rest.some(part => part === '.' || part === '..' || /[\\/]/.test(part))) return undefined
  return { repo, name, kind, rest }
}

/**
 * The ref an address's words name, and the path after it, as the repository's refs say: the
 * longest branch or tag the words start with, else a commit by its whole id (`commit`). None where
 * they name neither.
 */
export function refAndPath(rest: readonly string[], refs: Refs['refs']): { ref: string; fetch: string; path: string[]; commit?: true } | undefined {
  for (let end = rest.length; end > 0; end--) {
    const name = rest.slice(0, end).join('/')
    for (const kind of ['heads', 'tags']) {
      if (refs.has(`refs/${kind}/${name}`)) return { ref: name, fetch: `refs/${kind}/${name}`, path: rest.slice(end) }
    }
  }
  const [first, ...path] = rest
  return first !== undefined && /^[0-9a-f]{40}$/.test(first) ? { ref: first, fetch: first, path, commit: true } : undefined
}

/** A repository's branches and tags, the commit (or tag) each is at by its full name, and its default branch. */
export interface Refs {
  refs: ReadonlyMap<string, string>
  head?: string
}

/** A repository's refs as `git ls-remote --symref` lists them. */
export function refsListed(listed: string): Refs {
  const refs = new Map<string, string>()
  let head: string | undefined
  for (const line of listed.split('\n')) {
    const [said, name] = line.split('\t')
    if (said === undefined || name === undefined) continue
    if (said.startsWith('ref: ')) {
      if (name === 'HEAD' && said.startsWith('ref: refs/heads/')) head = said.slice('ref: refs/heads/'.length)
    } else if (!name.endsWith('^{}')) refs.set(name, said)
  }
  return { refs, ...(head !== undefined ? { head } : {}) }
}

/** The refs of the repository at `repo`, read from GitHub, git running in the folder `cwd`. Throws, in words for the person, why they could not be read. */
export async function readRefs(repo: string, cwd: string, git: GitRunner): Promise<Refs> {
  // Branches and tags alone: GitHub lists a pull request's refs too, thousands of them.
  const listed = await git(['ls-remote', '--symref', repo, 'HEAD', 'refs/heads/*', 'refs/tags/*'], cwd).catch((error: unknown) => {
    throw new Error(`${repo} could not be read: ${reasonOf(error)}`)
  })
  return refsListed(listed)
}

/** What a skill's address names in its repository, as the repository's refs say. */
export interface Followed {
  /** The branch, tag or commit, as a person names it (`main`). */
  ref: string
  /** It, as git fetches it. */
  fetch: string
  /** What the address names there, word by word. */
  path: string[]
  /** It is a branch, whose commits an update follows. */
  branch?: true
  /** The default branch, in place of the commit the address names. */
  instead?: true
}

/** What `address` names; with `latest`, what an update of it fetches: the default branch where it names a commit. None where it names no branch, tag or commit of the repository. */
export function followedBy(address: SkillAddress, { refs, head }: Refs, options: { latest?: boolean } = {}): Followed | undefined {
  if (address.kind === undefined) return head !== undefined ? { ref: head, fetch: `refs/heads/${head}`, path: [], branch: true } : { ref: 'its default branch', fetch: 'HEAD', path: [] }
  const found = refAndPath(address.rest, refs)
  if (!found) return undefined
  const { ref, fetch, path, commit } = found
  if (commit && options.latest && head !== undefined) return { ref: head, fetch: `refs/heads/${head}`, path, branch: true, instead: true }
  return { ref, fetch, path, ...(fetch.startsWith('refs/heads/') ? { branch: true as const } : {}) }
}

/**
 * Fetch the skill at `address` into `stage`: one commit, only its folder's files, its `.git` gone.
 * With `latest`, an address that names a commit is read as the same folder on the repository's
 * default branch, whose address it then follows. Throws, in words for the person, what is wrong with it.
 */
export async function fetchSkillFolder(address: string, stage: string, git: GitRunner, options: { latest?: boolean } = {}): Promise<FetchedFolder & { source: FetchedSource }> {
  const given = address.trim()
  const read = parseSkillAddress(given)
  if (!read) throw new Error(`${given || 'That'} is no address of a skill on GitHub: give the address of its SKILL.md (…/blob/<branch>/<folder>/SKILL.md) or of its folder (…/tree/<branch>/<folder>).`)
  const clone = join(stage, 'clone')
  await mkdir(clone)
  await git(['init', '-q'], clone)
  const followed = followedBy(read, await readRefs(read.repo, clone, git), options)
  if (!followed) throw new Error(`${read.rest.join('/')} starts with no branch, tag or commit of ${read.repo}.`)
  const { ref, fetch } = followed
  let { path } = followed
  const source = followed.instead ? [read.repo, read.kind!, ...ref.split('/'), ...path].map((word, index) => (index < 2 ? word : encodeURIComponent(word))).join('/') : given
  if (read.kind === 'blob') {
    if (path.at(-1) !== 'SKILL.md') throw new Error(`${given} is the address of a file that is no SKILL.md: give the address of a SKILL.md, or of its folder.`)
    path = path.slice(0, -1)
  }
  await git(['fetch', '-q', '--depth', '1', '--filter=blob:none', read.repo, fetch], clone).catch((error: unknown) => {
    throw new Error(`${read.repo} could not be fetched: ${reasonOf(error)}`)
  })
  const commit = (await git(['rev-parse', 'FETCH_HEAD'], clone)).trim()
  const folder = path.join('/')
  // The folder's files by their names alone: no file's content is fetched for this.
  const files = (await git(['ls-tree', '-r', '-z', '--name-only', 'FETCH_HEAD', ...(folder ? ['--', `${folder}/`] : [])], clone)).split('\0').filter(Boolean)
  if (!files.includes(folder ? `${folder}/SKILL.md` : 'SKILL.md')) throw new Error(`There is no SKILL.md in ${folder || 'the top of the repository'} on ${ref}.`)
  // Counted before a file is fetched: a repository given for a skill is not fetched whole.
  if (files.length > MAX_SKILL_FILES) throw new Error(`${folder || read.repo} holds ${files.length} files: a skill holds at most ${MAX_SKILL_FILES}.`)
  if (folder) await git(['sparse-checkout', 'set', '--no-cone', `/${folder}/`], clone)
  // Nothing of the person's git setup runs on what was fetched: no hook of theirs.
  await git(['-c', 'core.hooksPath=/dev/null', 'checkout', '-q', '--detach', 'FETCH_HEAD'], clone)
  await rm(join(clone, '.git'), { recursive: true, force: true })
  return { dir: join(clone, ...path), source: { address: source, commit, ref }, named: path.at(-1) ?? read.name }
}

/** What git says when no login it has can read a repository, or there is none: GitHub answers both alike. */
const NO_LOGIN = /could not read Username|Authentication failed|terminal prompts disabled|Repository not found/i

/** Why a git call failed: that nothing here can read the repository, else in git's own last words. */
function reasonOf(error: unknown): string {
  const said = (error as { stderr?: unknown }).stderr
  const text = typeof said === 'string' && said.trim() ? said : error instanceof Error ? error.message : String(error)
  if (NO_LOGIN.test(text)) return "there is no such repository, or no account of OpenAgent's can read it. A private one needs an account, added in Settings › Accounts."
  return text.trim().split('\n').filter(Boolean).at(-1) ?? 'git failed'
}
