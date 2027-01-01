import { basename, dirname, join } from 'node:path'
import { rename, stat } from 'node:fs/promises'
import { START_FROM } from './start-from.js'
import type { Settings } from '@openagt/plugins'
import { currentBranch, errorMessage, isBranchName, nodeGitRunner, publishedBase, type GitRunner } from '@openagt/git'
import { sessionsHome } from '@openagt/local-data'
import { agentBranchName, worktreePath, type GitBranchesFacts, type GitBranchesOptions, type SessionProject } from '@openagt/sessions/folder'
import type { EndedSession, ReleasedFolder } from '@openagt/sessions/plugin'
import { attachCheckout, createCheckout } from './checkout.js'
import { syncProjectFolder } from './folder-behind.js'
import { reclaimWorktree } from './reclaim.js'
import { dropUntouchedCopies, openSessionFolder, sessionRepos } from './session-folder.js'
import type { AddedWorktree } from './worktree.js'
import { PROJECTS_ENV, projectsLine, SESSION_ENV } from './add.js'

// What git-branches does in a session, step by step (`in-session.ts` puts it on the session): its checkout, made before
// anything is linked into it; the copies of its repos; and the checkout reclaimed once the record says how the
// session ended.

/** The session {@link makeCheckout} makes a checkout for. */
export interface CheckoutFor {
  id: string
  /** The project it is in. */
  project: { id: string; dir: string }
  options?: GitBranchesOptions | undefined
  /** The session goes on, on the branch its record names; absent on its first start. */
  resumed?: { branch?: string | undefined } | undefined
  settings: Settings
}

/** A session's checkout, once made. */
export interface Checkout {
  /** The folder its agent works in. */
  workspace: string
  /** What was found out making it, over what its record had. */
  facts: GitBranchesFacts
}

/**
 * The session's checkout of the project, the branches package's one
 * sequence, on a fresh branch or on the one the session was given. A continued session goes on in the
 * checkout it kept, or in a new one attached to its branch.
 *
 * A session that makes its own branch writes down the commit the branch was made at, kept for its
 * whole life: the session's own work is what came after it, which is how it is still told apart once
 * it is merged. A branch the session was given holds another session's work, begun elsewhere, and a branch
 * a continued session still has holds its own, so neither writes one; a branch that was gone
 * everywhere, made again from where its base is now, writes the new one.
 */
export async function makeCheckout({ id, project, options = {}, resumed, settings }: CheckoutFor, git: GitRunner = nodeGitRunner()): Promise<Checkout> {
  const { dir } = project
  // The branch ends up on git's command line: only a branch name goes there. Refused, not dropped:
  // a session started from the main branch instead would be a silent swap.
  for (const named of [options.base, options.branch]) if (named !== undefined && !isBranchName(named.replace(/^refs\/remotes\//, ''))) throw new Error(`not a branch name: ${named}`)
  if (resumed) {
    const checkout = await keptCheckout(dir, id, resumed.branch, options.base, git)
    return { workspace: checkout.path, facts: { branch: checkout.branch, ...(checkout.again ? { again: true, ...(await startCommit(checkout.path, git)) } : {}) } }
  }
  const base = options.base ?? (options.branch === undefined ? await pickedBase(project.id, dir, settings, git) : undefined)
  const checkout =
    options.branch !== undefined
      ? await attachCheckout(dir, { agentId: id, branch: options.branch }, git)
      : await createCheckout(dir, { agentId: id, ...(base !== undefined ? { base } : {}) }, git)
  // A default checkout just fetched main. An explicitly picked branch may not have.
  const origin = base !== undefined || options.branch !== undefined ? git : undefined
  await syncProjectFolder(dir, { git, origin }).catch(() => undefined)
  return { workspace: checkout.path, facts: { branch: checkout.branch, ...(options.branch === undefined ? await startCommit(checkout.path, git) : {}) } }
}

/**
 * The copies of repos a session in a project has beside its checkout, in its session's folder: of the
 * ones picked for it (`repos`), and the ones its project adds beside its own (`beside`, their
 * folders), each named beside the ones picked, a repo picked already once. The agent starts in the
 * checkout and would not find them: it is told where each one made now is. Nothing for a session with
 * none of either.
 */
export async function copyRepos(id: string, { repos = [], beside = [] }: { repos?: GitBranchesOptions['repos']; beside?: readonly string[] | undefined }, git: GitRunner = nodeGitRunner()): Promise<GitBranchesFacts | undefined> {
  const added = await sessionRepos(beside, git, repos)
  if (repos.length + added.length === 0) return undefined
  const folder = await openSessionFolder(sessionsHome(), id, [...repos, ...added], git)
  return { copies: copiesIn(id, folder), ...(added.length > 0 ? { repos: [...repos, ...added] } : {}) }
}

/** The copies just made in a session's folder, as the session's facts name them. */
function copiesIn(id: string, { path, made }: Awaited<ReturnType<typeof openSessionFolder>>): NonNullable<GitBranchesFacts['copies']> {
  return { folder: path, branch: agentBranchName(id), made: made.map(({ name, from }) => ({ name, from })) }
}

/**
 * Where a session of the project starts from when its options name nothing: the pick made in the
 * launcher for every next session of the project (`START_FROM`), the branch its folder is on now, or
 * origin's copy of one of its branches; origin's default branch with none. A folder on no branch
 * has no local branch to start from.
 */
async function pickedBase(projectId: string, dir: string, settings: Settings, git: GitRunner): Promise<string | undefined> {
  const pick = (await settings.get(START_FROM).catch(() => ({}) as Record<string, never>))[projectId]
  if (pick?.kind === 'local') return currentBranch(dir, git)
  // One of the folder's own branches, as committed there: by its full name, never taken for origin's.
  if (pick?.kind === 'branch') return `refs/heads/${pick.branch}`
  return pick?.kind === 'published' ? publishedBase(pick.branch) : undefined
}

/**
 * What the agent is told of the repos the task is about, beside the project: the copies of the
 * session's repos made for this start, where each is and where it came from.
 */
export function copiesLine({ folder, branch, made }: NonNullable<GitBranchesFacts['copies']>): string {
  const copies = made.map(repo => `${join(folder, repo.name)} (copied from ${repo.from})`).join(', ')
  return `Context: this session has its own ${made.length === 1 ? 'copy of a repo' : 'copies of repos'}, on the branch ${branch}: ${copies}. Read and change ${made.length === 1 ? 'it' : 'them'} there, not in the folder${made.length === 1 ? '' : 's'} copied from.`
}

/**
 * The person's projects the session may bring in itself (Auto), handed to its agent's environment
 * with the session's id: what its `add` command reads. A fresh session with no project is told
 * their names with its first prompt, and Rom's rule (11-22): the picked project is not what the
 * agent starts from; it finds the one the work needs, asks when it cannot tell, and brings it in.
 * Injected names, not a command that lists them (Rom, 11-24: cheaper). A project the session has a
 * copy of already is not offered; a resume was told them when it began.
 *
 * The command is this package's, `branches`, which every session's agent has on its PATH (`in-session.ts`),
 * a session with no project's too.
 */
export function projectsToAdd(
  id: string,
  { inProject, projects, repos = [], resumed }: { inProject: boolean; projects: readonly SessionProject[]; repos?: GitBranchesOptions['repos']; resumed: boolean },
): { env: Record<string, string>; tell?: string } {
  if (projects.length === 0) return { env: {} }
  const env = { [PROJECTS_ENV]: JSON.stringify(projects), [SESSION_ENV]: id }
  if (inProject || resumed) return { env }
  const offered = projects.filter(({ dir }) => !repos.some(repo => repo.from === dir))
  return { env, ...(offered.length > 0 ? { tell: projectsLine(offered.map(({ name }) => name)) } : {}) }
}

/**
 * A continued session's checkout: the one it kept, or a new one attached to its branch; a branch that
 * went with the checkout, for holding nothing, starts again from `base`, or origin's default branch.
 * A folder in its place that is no checkout (what a server left running wrote after the removal, or a
 * removal cut short) is moved aside: git run in it acts on the project's folder, on the person's branch.
 */
async function keptCheckout(dir: string, id: string, branch: string | undefined, base: string | undefined, git: GitRunner): Promise<AddedWorktree> {
  const on = branch ?? agentBranchName(id)
  const path = worktreePath(dir, id)
  if (await stat(join(path, '.git')).then(() => true, () => false)) return { path, branch: on }
  if (await stat(path).then(() => true, () => false)) await rename(path, join(dirname(path), `.left-${basename(path)}-${Date.now()}`))
  return attachCheckout(dir, { agentId: id, branch: on, ...(base !== undefined ? { base } : {}) }, git)
}

/** The commit a checkout just made is at: where the session's own work begins. Nothing when git cannot say. */
async function startCommit(checkout: string, git: GitRunner): Promise<{ baseCommit?: string }> {
  const commit = (await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], checkout).catch(() => '')).trim()
  return commit ? { baseCommit: commit } : {}
}

/**
 * The checkout goes once its branch holds everything in it (the branches rule) and all of that is
 * merged already. The branch stays on this computer: nothing is pushed here, publishing is the
 * agent's when it was asked, the person's otherwise. A dirty tree keeps the checkout, and so does a
 * branch holding work not merged yet (#2416): a message sent to the session later goes on there, with
 * what it built, and the sweep takes the checkout once the work is merged. So does a session that
 * committed nothing: its next message goes on there with what it installed and built, the files
 * git ignores, and the sweep takes the checkout once the session has had none for a while (`keepEmpty`).
 * As it ends (`copies`), a session keeps, of its copies of repos, the ones that hold work: the ones it never
 * touched go, the ones added while it went on too.
 */
export async function release({ id, project, checkout, baseCommit, keepEmpty, merged, copies }: EndedSession, git: GitRunner = nodeGitRunner()): Promise<ReleasedFolder> {
  const reclaimed =
    checkout === undefined
      ? ({ ok: false, reason: 'no checkout' } as const)
      : await reclaimWorktree(project.dir, checkout, { birthBranch: agentBranchName(id), ...(baseCommit !== undefined ? { from: baseCommit } : {}), keepWork: { empty: keepEmpty, ...(merged ? { merged } : {}) }, git }).catch(
          (err: unknown) => ({ ok: false, reason: errorMessage(err) }) as const,
        )
  if (copies) await dropUntouchedCopies(sessionsHome(), id, git).catch(() => {})
  return reclaimed.ok ? { reclaimed: true, ...(reclaimed.branchesDeleted ? { deleted: reclaimed.branchesDeleted } : {}) } : { reclaimed: false, reason: reclaimed.reason }
}
