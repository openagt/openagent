import { stat } from 'node:fs/promises'
import { errorMessage, nodeGitRunner } from './git.js'
import { type GitRunner, START_FROM, isBranchName, type RunContext, type Settings, sessionsHome, PROJECTS, projectLabels, projectNameOf, repositoryAddress, worksInFolder } from '@openagt/hooks'
import { publishedBase, agentBranchName } from './branch-names.js'
import { attachCheckout, createCheckout } from './checkout.js'
import { syncProjectFolder } from './folder-behind.js'
import { reclaimWorktree } from './reclaim.js'
import { leaveFolder, openInFolder } from './in-folder.js'
import { folderName } from './repo-names.js'
import { checkedRepos, dropUntouchedCopies, openSessionFolder, sessionRepos, SESSION_FOLDER_STAYS } from './session-folder.js'
import { currentBranch, worktreeBranch, worktreePath, type AddedWorktree } from './worktree.js'
import { dropScratch, openScratch } from './scratch.js'
import { PROJECTS_ENV, projectsLine, SESSION_ENV, type SessionProject } from './add.js'

// git-branches' part of a run, which sessions calls: where the run works, made before anything is
// linked into it; the branch the agent left its work on, read back once its turns are over; and the
// checkout reclaimed once the record says how the run ended. What it finds out is in the run's facts
// (`RunFacts['git-branches']`), which the run's record keeps and a resume starts from.

/**
 * Where the run works: for a run with no project, a folder of its own in the sessions home, with
 * a copy of each of its repos; else a checkout of the project, the branches package's one
 * sequence, on a fresh branch or on the one the run was given. A continued run goes on in the
 * checkout it kept, or in a new one attached to its branch. A run in a project has the copies of
 * its repos too, the ones picked for it and the ones its project adds beside its own (projects'
 * facts), in a session's folder beside its checkout, and its prompt says where each one made now
 * is: the agent starts in the checkout, and would not find them.
 *
 * A run that makes its own branch writes down the commit the branch was made at, kept for its
 * whole life: the run's own work is what came after it, which is how it is still told apart once
 * it is merged. A branch the run was given holds another run's work, begun elsewhere, and a branch
 * a continued run still has holds its own, so neither writes one; a branch that was gone
 * everywhere, made again from where its base is now, writes the new one.
 *
 * A run told to work in the project's folder itself (`worksIn`) gets no checkout, no branch and no
 * commit of its start: it works on what the folder holds, and its facts name no branch, so nothing
 * takes the person's branch for the run's (`in-folder.ts`).
 *
 * Every run has a scratch folder in its session's folder (`scratch.ts`), its agent's `TMPDIR`.
 */
export async function makeCheckout(ctx: RunContext, git: GitRunner = nodeGitRunner(ctx.env)): Promise<void> {
  await makeWorkspace(ctx, git)
  // Its commands' scratch files go in its session's scratch folder, where the person sees them, rather than loose in /tmp.
  ctx.env['TMPDIR'] = await openScratch(sessionsHome(), ctx.id)
}

async function makeWorkspace(ctx: RunContext, git: GitRunner): Promise<void> {
  const options = ctx.options['git-branches'] ?? {}
  // The repos are named by whoever wrote the options: a name that is no folder's, or a folder that is no repository's, refuses the run.
  const repos = await checkedRepos(options.repos ?? [], git)
  if (!ctx.project) {
    const folder = await openSessionFolder(sessionsHome(), ctx.id, repos, git)
    ctx.workspace = folder.path
    // A fresh run starts in the folder that holds its copies; a resume given more is told of the new ones (projects' line).
    if (ctx.resume && folder.made.length > 0) ctx.facts['git-branches'] = { ...ctx.facts['git-branches'], copies: { folder: folder.path, branch: agentBranchName(ctx.id), made: folder.made.map(({ name, from }) => ({ name, from })) } }
    return
  }
  const { dir } = ctx.project
  const before = ctx.facts['git-branches'] ?? {}
  // The branch ends up on git's command line: only a branch name goes there. Refused, not dropped:
  // a run started from the main branch instead would be a silent swap.
  for (const named of [options.base, options.branch]) if (named !== undefined && !isBranchName(named.replace(/^refs\/remotes\//, ''))) throw new Error(`not a branch name: ${named}`)
  const inFolder = worksInFolder(ctx.options)
  if (inFolder && (options.base !== undefined || options.branch !== undefined)) throw new Error("A session that works in the project's folder is on the branch the folder has out: it starts from no other.")
  const base = options.base ?? (!inFolder && options.branch === undefined && !ctx.resume ? await pickedBase(ctx.project.id, dir, ctx.settings, git) : undefined)
  if (inFolder) {
    await openInFolder(dir, ctx.id, git)
    ctx.workspace = dir
    ctx.context.push({ text: IN_FOLDER_LINE })
  } else if (ctx.resume) {
    const checkout = await keptCheckout(dir, ctx.id, before.branch, options.base, git)
    ctx.workspace = checkout.path
    ctx.facts['git-branches'] = { ...before, branch: checkout.branch, ...(checkout.again ? { again: true, ...(await startCommit(checkout.path, git)) } : {}) }
  } else {
    const checkout =
      options.branch !== undefined
        ? await attachCheckout(dir, { agentId: ctx.id, branch: options.branch }, git)
        : await createCheckout(dir, { agentId: ctx.id, ...(base !== undefined ? { base } : {}) }, git)
    // A default checkout just fetched main. An explicitly picked branch may not have.
    const origin = base !== undefined || options.branch !== undefined ? git : undefined
    await syncProjectFolder(dir, { git, origin }).catch(() => undefined)
    ctx.workspace = checkout.path
    ctx.facts['git-branches'] = { branch: checkout.branch, ...(options.branch === undefined ? await startCommit(checkout.path, git) : {}) }
  }
  // The repos the project adds beside its own (projects' facts), each named beside the ones picked, a repo picked already once.
  const beside = await sessionRepos(ctx.facts.projects?.beside ?? [], git, repos)
  if (repos.length + beside.length === 0) return
  const copies = await openSessionFolder(sessionsHome(), ctx.id, [...repos, ...beside], git)
  ctx.facts['git-branches'] = { ...ctx.facts['git-branches'], copies: { folder: copies.path, branch: agentBranchName(ctx.id), made: copies.made.map(({ name, from }) => ({ name, from })) }, ...(beside.length > 0 ? { repos: [...repos, ...beside] } : {}) }
}

/**
 * Where a run of the project starts from when its options name nothing: the pick made in the
 * launcher for every next run of the project (`START_FROM`), the branch its folder is on now, or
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

/** What an agent that works in the project's own folder is told with its prompt: the branches skill, written for a checkout of its own, says the rest. */
export const IN_FOLDER_LINE =
  "You work in the project's own folder, not in a checkout of your own: the person has it open, and may have uncommitted changes in it. Stay on the branch it is on, and leave what you did not change as it is. Create a branch, commit, or push only when a message asks for it."

/**
 * The person's projects the session may bring in itself (Auto), handed to its agent's environment
 * with the session's id: what its `add` command reads. A fresh session with no project is told
 * their names with its first prompt, and Rom's rule (11-22): the picked project is not what the
 * agent starts from; it finds the one the work needs, asks when it cannot tell, and brings it in.
 * Injected names, not a command that lists them (Rom, 11-24: cheaper). A project the session has a
 * copy of already is not offered; a resume was told them when it began.
 *
 * The command is this package's, `branches`, which every run's agent has on its PATH (`linkSkills`
 * in skills), a session with no project's too.
 */
export async function tellProjects(ctx: RunContext): Promise<void> {
  const options = ctx.options['git-branches'] ?? {}
  // A session with no project is handed the person's projects (Any projects): the ones its options
  // name, else the list of projects on this computer, each whose folder is still here.
  const projects = options.projects ?? (ctx.project ? [] : await listedProjects(ctx.settings))
  if (projects.length === 0) return
  ctx.env[PROJECTS_ENV] = JSON.stringify(projects)
  ctx.env[SESSION_ENV] = ctx.id
  if (ctx.project || ctx.resume) return
  const offered = projects.filter(project => !(options.repos ?? []).some(repo => repo.from === project.dir))
  if (offered.length > 0) ctx.context.push({ text: projectsLine(offered.map(project => project.name)) })
}

/** The projects on this computer's list (`projects.list`), by the names the dashboard shows, which no two share, and their folders: the ones whose folder is here. */
async function listedProjects(settings: Settings): Promise<SessionProject[]> {
  const records = await settings.get(PROJECTS).catch(() => [])
  const listed = await Promise.all(
    records.map(async ({ id, path, label }) => ({
      id,
      path,
      label,
      name: await projectNameOf(path).catch(() => folderName(path)),
      remote: await repositoryAddress(path).catch(() => undefined),
      here: await stat(path).then(s => s.isDirectory(), () => false),
    })),
  )
  // Of the whole list, as the dashboard works them out: a project whose folder is gone still has its name there.
  const labels = projectLabels(listed)
  return listed.flatMap(({ id, path, here }) => (here ? [{ name: labels.get(id)!, dir: path }] : []))
}

/**
 * A continued run's checkout: the one it kept, or a new one attached to its branch; a branch that
 * went with the checkout, for holding nothing, starts again from `base`, or origin's default branch.
 */
async function keptCheckout(dir: string, id: string, branch: string | undefined, base: string | undefined, git: GitRunner): Promise<AddedWorktree> {
  const on = branch ?? agentBranchName(id)
  const path = worktreePath(dir, id)
  if (await stat(path).then(s => s.isDirectory(), () => false)) return { path, branch: on }
  return attachCheckout(dir, { agentId: id, branch: on, ...(base !== undefined ? { base } : {}) }, git)
}

/** The commit a checkout just made is at: where the run's own work begins. Nothing when git cannot say. */
async function startCommit(checkout: string, git: GitRunner): Promise<{ baseCommit?: string }> {
  const commit = (await git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], checkout).catch(() => '')).trim()
  return commit ? { baseCommit: commit } : {}
}

/** The branch the agent left its work on: it renames its branch itself. A session's folder has none. */
export async function readBranch(ctx: RunContext, git: GitRunner = nodeGitRunner()): Promise<void> {
  const facts = ctx.facts['git-branches']
  if (facts?.branch === undefined || ctx.workspace === undefined) return
  facts.branch = (await worktreeBranch(ctx.workspace, git).catch(() => undefined)) ?? facts.branch
}

/**
 * The checkout goes once its branch holds everything in it (the branches rule) and all of that is
 * merged already. The branch stays on this machine: nothing is pushed here, publishing is the
 * agent's when it was asked, the person's otherwise. A dirty tree keeps the checkout, and so does a
 * branch holding work not merged yet (#2416): a message sent to the run later goes on there, with
 * what it built, and the sweep takes the checkout once the work is merged. So does a run that
 * committed nothing: its next message goes on there with what it installed and built, the files
 * git ignores, and the sweep takes the checkout once the run has had none for a while. A waiting
 * run keeps it on purpose: the answer resumes the run there; so does one paused while OpenAgent
 * restarted, which goes on there. A session's folder is its work, kept
 * for the person and for the run going on later. A run in a project keeps, of its copies of repos,
 * the ones that hold work. A run that worked in the project's folder leaves it as it is, whatever
 * it holds. Its scratch folder goes with its checkout (`reclaim.ts`), and while it
 * holds nothing: its next leg makes it again.
 */
export async function reclaim(ctx: RunContext, git: GitRunner = nodeGitRunner()): Promise<void> {
  await reclaimCheckout(ctx, git)
  await dropScratch(sessionsHome(), ctx.id, 'empty')
}

async function reclaimCheckout(ctx: RunContext, git: GitRunner): Promise<void> {
  const facts = (ctx.facts['git-branches'] ??= {})
  if (ctx.project && worksInFolder(ctx.options)) await leaveFolder(ctx.project.dir, ctx.id, git).catch(() => {})
  if (ctx.workspace === undefined) facts.reclaimed = { reclaimed: false, reason: 'no checkout' }
  else if (ctx.outcome?.status === 'waiting' || ctx.outcome?.status === 'paused') facts.reclaimed = { reclaimed: false, reason: ctx.outcome.status }
  else if (!ctx.project) facts.reclaimed = { reclaimed: false, reason: SESSION_FOLDER_STAYS }
  else if (worksInFolder(ctx.options)) {
    facts.reclaimed = { reclaimed: false, reason: "it worked in the project's folder" }
    await dropUntouchedCopies(sessionsHome(), ctx.id, git).catch(() => {})
  } else {
    const from = facts.baseCommit
    const reclaimed = await reclaimWorktree(ctx.project.dir, ctx.workspace, { birthBranch: agentBranchName(ctx.id), ...(from !== undefined ? { from } : {}), keepWork: { empty: true }, git }).catch(
      (err: unknown) => ({ ok: false, reason: errorMessage(err) }) as const,
    )
    facts.reclaimed = reclaimed.ok ? { reclaimed: true, ...(reclaimed.branchesDeleted ? { deleted: reclaimed.branchesDeleted } : {}) } : { reclaimed: false, reason: reclaimed.reason }
    // Its copies of repos, the ones added while it went on too: the ones it never touched go with the run, the rest stay with their work.
    await dropUntouchedCopies(sessionsHome(), ctx.id, git).catch(() => {})
  }
}
