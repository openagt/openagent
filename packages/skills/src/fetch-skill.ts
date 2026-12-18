import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { GitRunner } from '@openagt/hooks'

// A skill's folder, fetched from its address on GitHub (#2847): the address of its `SKILL.md`
// (`…/blob/<branch>/<path>/SKILL.md`), of its folder (`…/tree/<branch>/<path>`), or of a
// repository that is one skill. Git fetches it, so a private repository works with the account the
// computer has there: one commit, no file's content but the folder's, nothing of it run.

/** A skill's folder in the stage: where it is, the commit it was copied at, and its folder's name where it came from. */
export interface FetchedFolder {
  dir: string
  /** The commit it was copied at; none for one pasted. */
  commit?: string
  /** The name of its folder where it came from: the skill's name where its `SKILL.md` names none. */
  named?: string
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
 * longest branch or tag the words start with, else a commit by its whole id. None where they name
 * neither.
 */
export function refAndPath(rest: readonly string[], refs: ReadonlySet<string>): { ref: string; fetch: string; path: string[] } | undefined {
  for (let end = rest.length; end > 0; end--) {
    const name = rest.slice(0, end).join('/')
    for (const kind of ['heads', 'tags']) {
      if (refs.has(`refs/${kind}/${name}`)) return { ref: name, fetch: `refs/${kind}/${name}`, path: rest.slice(end) }
    }
  }
  const [first, ...path] = rest
  return first !== undefined && /^[0-9a-f]{40}$/.test(first) ? { ref: first, fetch: first, path } : undefined
}

/** Fetch the skill at `address` into `stage`: one commit, only its folder's files, its `.git` gone. Throws, in words for the person, what is wrong with it. */
export async function fetchSkillFolder(address: string, stage: string, git: GitRunner): Promise<FetchedFolder> {
  const read = parseSkillAddress(address)
  if (!read) throw new Error(`${address.trim() || 'That'} is no address of a skill on GitHub: give the address of its SKILL.md (…/blob/<branch>/<folder>/SKILL.md) or of its folder (…/tree/<branch>/<folder>).`)
  const clone = join(stage, 'clone')
  await mkdir(clone)
  await git(['init', '-q'], clone)
  let ref = 'its default branch'
  let fetch = 'HEAD'
  let path: string[] = []
  if (read.kind !== undefined) {
    const listed = await git(['ls-remote', '--refs', read.repo], clone).catch((error: unknown) => {
      throw new Error(`${read.repo} could not be read: ${reasonOf(error)}`)
    })
    const refs = new Set(listed.split('\n').map(line => line.split('\t')[1]).filter((one): one is string => one !== undefined))
    const found = refAndPath(read.rest, refs)
    if (!found) throw new Error(`${read.rest.join('/')} starts with no branch, tag or commit of ${read.repo}.`)
    ;({ ref, fetch, path } = found)
  }
  if (read.kind === 'blob') {
    if (path.at(-1) !== 'SKILL.md') throw new Error(`${address.trim()} is the address of a file that is no SKILL.md: give the address of a SKILL.md, or of its folder.`)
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
  return { dir: join(clone, ...path), commit, named: path.at(-1) ?? read.name }
}

/** Why a git call failed, in its own last words. */
function reasonOf(error: unknown): string {
  const said = (error as { stderr?: unknown }).stderr
  const text = typeof said === 'string' && said.trim() ? said : error instanceof Error ? error.message : String(error)
  return text.trim().split('\n').filter(Boolean).at(-1) ?? 'git failed'
}
