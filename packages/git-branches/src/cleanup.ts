import { lstat, readdir, readlink, rmdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { BRANCHES_DIR, isAgentBranch, dropInFolder, projectCopies } from '@openagt/sessions/folder'
import { nodeGitRunner, repositoryCheckouts, unexcludeFromGit, type GitRunner } from '@openagt/git'
import { reclaimSession, reclaimRefusalLine } from './remove-copy.js'
import { reconcileBranchLinks } from './branch-links.js'
import { OWN_SKILL, skillLinkPaths, type SkillLink } from './skill-links.js'

/**
 * What this tool left in a project, removed, for a person who removes the project from the list and
 * asks for the tool's files to go too (`ui.lifecycle`'s `projectRemoved`, `module.ts`). The tool
 * removes its own and nothing else: `projects` holds no list of this tool's files.
 *
 * Every agent copy goes under the reclaim rule, as `prune` does it: one holding uncommitted
 * work stays, named with the reason, and a branch with work on it is never deleted. The copies
 * directory goes only once it is empty: whatever else sits in it (another tool's copy, a
 * person's file) keeps it, each named. Nothing is pushed.
 *
 * The rules that hide this tool's files from git are the repository's, read by every copy of
 * it, so a rule goes only when this pass removed what it hid and no copy of the repository
 * still holds such a thing: the rules for the links once no agent copy is left anywhere, the
 * rule for the directory once no copy has one.
 */

/** What a clean-up removed, and what it kept, each by its path from the project's root, with why. */
export interface CopiesCleanup {
  removed: string[]
  kept: { path: string; reason: string }[]
}

/** The clean-up of the project at `repo`. */
export async function cleanupCopies(repo: string, git: GitRunner = nodeGitRunner()): Promise<CopiesCleanup> {
  const dir = join(repo, BRANCHES_DIR)
  const removed: string[] = []
  const kept: CopiesCleanup['kept'] = []
  for (const { sessionId, path } of await projectCopies(repo)) {
    // A session that worked in the project's folder has no copy: its own folder holds none of the project's work.
    if (await dropInFolder(repo, sessionId, 'unused')) {
      removed.push(`${BRANCHES_DIR}/${basename(path)}`)
      continue
    }
    const outcome = await reclaimSession(repo, sessionId, git)
    const stayed = outcome.ok ? undefined : reclaimRefusalLine(sessionId, outcome)
    if (stayed === undefined) removed.push(`${BRANCHES_DIR}/${basename(path)}`)
    else kept.push({ path: `${BRANCHES_DIR}/${basename(path)}`, reason: stayed })
  }
  // The links named after a copy that just went are stale from this moment.
  await reconcileBranchLinks(repo, { git })

  for (const name of await readdir(dir).catch((): string[] => [])) {
    const path = `${BRANCHES_DIR}/${name}`
    if (kept.some(entry => entry.path === path)) continue
    // This tool's own link, named as the branch a kept copy is on: it stays with its copy.
    const target = await readlink(join(dir, name)).catch(() => undefined)
    if (target !== undefined && kept.some(entry => entry.path === `${BRANCHES_DIR}/${target}`)) continue
    kept.push({ path, reason: 'not made by OpenAgent' })
  }
  // rmdir, never a recursive remove: a file that appeared since the listing keeps the directory.
  const gone = kept.length === 0 && (await rmdir(dir).then(() => true, () => false))
  if (gone) removed.push(BRANCHES_DIR)
  else if (kept.length === 0 && (await lstat(dir).then(() => true, () => false))) kept.push({ path: BRANCHES_DIR, reason: 'not empty' })

  if (removed.length > 0) {
    const copies = await repositoryCheckouts(repo, git).catch(() => undefined)
    if (copies) {
      // A link lives in a session's copy: with none left in the repository, the rules hide nothing.
      if (!kept.some(entry => isAgentBranch(basename(entry.path))) && !copies.some(isCopy)) {
        for (const path of skillLinkPaths(OWN_SKILL)) await unexcludeFromGit(repo, `/${path}`, undefined, git).catch(() => {})
      }
      if (gone && !(await anyHolds(copies, BRANCHES_DIR))) await unexcludeFromGit(repo, `/${BRANCHES_DIR}`, undefined, git).catch(() => {})
    }
  }
  return { removed, kept }
}

/**
 * Take back the rules that hide `skills`' links, for a caller that had skills of its own linked
 * into the copies (`SkillLink`) and now removes what it left in the project. Under this
 * tool's own rule for its links: a rule goes once no agent copy is left anywhere in the
 * repository, since every copy reads the one exclude file.
 */
export async function liftSkillRules(repo: string, skills: readonly SkillLink[], git: GitRunner = nodeGitRunner()): Promise<void> {
  const copies = await repositoryCheckouts(repo, git).catch(() => undefined)
  if (!copies) return
  if ((await projectCopies(repo)).length > 0 || copies.some(isCopy)) return
  for (const skill of skills) for (const path of skillLinkPaths(skill)) await unexcludeFromGit(repo, `/${path}`, undefined, git).catch(() => {})
}

/** Whether a copy of the repository is an agent's: a folder under `.branches/` named as an agent branch. */
function isCopy(path: string): boolean {
  return basename(dirname(path)) === BRANCHES_DIR && isAgentBranch(basename(path))
}

/** Whether any of `copies` holds something at `name`. */
async function anyHolds(copies: readonly string[], name: string): Promise<boolean> {
  for (const copy of copies) if (await lstat(join(copy, name)).then(() => true, () => false)) return true
  return false
}
