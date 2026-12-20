import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GitRunner } from '@openagt/hooks'
import { followedBy, parseSkillAddress, readRefs } from './fetch-skill.js'

// Where an installed skill's commit stands on the branch its Update follows (#2919), read from
// GitHub by git, so a private repository works as it does for installing: the branch's newest
// commit, and only where that is another one, the branch's last commits, with none of their files.

/** Where an installed skill's commit stands. */
export interface SkillStanding {
  /** The commit as a person names it: `main`, `main~3`, `main~100+` past the commits read, or the tag the address names. None for a commit its branch does not hold. */
  name?: string
  /** The branch an update brings; none for a tag, which names one commit. */
  branch?: string
  /** It is the branch's newest commit. */
  newest: boolean
}

/** How many commits behind its branch's newest a commit is counted: past it, the count is not read further. */
export const MAX_BEHIND = 100

/**
 * Where the commit a skill was copied at stands on its branch: the one its address names, or the
 * default one where it names a commit or nothing. None where the address names nothing there any
 * more. Throws where the repository cannot be read.
 */
export async function standingOf(source: { address: string; commit: string }, git: GitRunner): Promise<SkillStanding | undefined> {
  const address = parseSkillAddress(source.address)
  if (!address) return undefined
  const dir = await mkdtemp(join(tmpdir(), 'openagent-skill-standing-'))
  try {
    const refs = await readRefs(address.repo, dir, git)
    const followed = followedBy(address, refs, { latest: true })
    if (!followed) return undefined
    const { ref, fetch } = followed
    if (!followed.branch) return fetch.startsWith('refs/tags/') ? { name: ref, newest: false } : undefined
    if (refs.refs.get(fetch) === source.commit) return { name: ref, branch: ref, newest: true }
    await git(['init', '-q'], dir)
    await git(['fetch', '-q', '--no-tags', '--depth', String(MAX_BEHIND + 1), '--filter=tree:0', address.repo, fetch], dir)
    // Counted along the branch's own commits, as `main~3` counts: a merge is one, whatever it brought.
    const behind = (await commits(['--first-parent', 'FETCH_HEAD'], dir, git)).indexOf(source.commit)
    if (behind >= 0) return { name: behind === 0 ? ref : `${ref}~${behind}`, branch: ref, newest: behind === 0 }
    const further = (await git(['rev-parse', '--is-shallow-repository'], dir)).trim() === 'true' && !(await commits(['FETCH_HEAD'], dir, git)).includes(source.commit)
    return { ...(further ? { name: `${ref}~${MAX_BEHIND}+` } : {}), branch: ref, newest: false }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** The commits `git rev-list` lists, newest first. */
async function commits(args: string[], dir: string, git: GitRunner): Promise<string[]> {
  return (await git(['rev-list', ...args], dir)).split('\n').filter(Boolean)
}
