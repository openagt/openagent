import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { errorMessage, nodeGitRunner } from './git.js'
import { type GitRunner, START_FROM, defineModule, isBranchName, RunOrder, type AppContext, type AttentionArgs, type AttentionItem, type ModuleDefinition, type ProjectRef, type RunContext, type Settings, sessionsHome, PROJECTS, projectLabels, projectNameOf, repositoryAddress, repositoryStamp, runName, type RunSummary, type SessionProject, worksInFolder } from '@openagt/hooks'
import { publishedBase, agentBranchName, agentIdFromWorktreeDir } from './branch-names.js'
import { readBranchesAhead, uncommittedNow } from './branch-ahead.js'
import { checkoutStamp } from './branch-state.js'
import { attachCheckout, createCheckout } from './checkout.js'
import { cleanup } from './cleanup.js'
import { syncProjectFolder } from './folder-behind.js'
import { branchesOnOrigin } from './origin-branches.js'
import { originGit } from './origin-git.js'
import { reclaimWorktree } from './reclaim.js'
import { leaveFolder, openInFolder } from './in-folder.js'
import { folderName, isCopyName } from './repo-names.js'
import { checkedRepos, dropUntouchedCopies, openSessionFolder, sessionRepos, SESSION_FOLDER_STAYS } from './session-folder.js'
import { unpublishedItems, unpublishedRuns, withCopies, type CopyWork, type Unpublished } from './unpublished.js'
import { readHandoff, sessionCopies, workAt } from './handoff.js'
import { currentBranch, worktreeBranch, worktreeDirEntries, worktreePath, type AddedWorktree } from './worktree.js'
import { sessionFolder } from './sessions.js'
import { dropLeftScratches, dropScratch, openScratch } from './scratch.js'
import { runFolders } from './run-folders.js'
import { runRepos } from './run-repos.js'
import { keptRead, type Kept } from './kept-read.js'
import { PROJECTS_ENV, projectsLine, SESSION_ENV } from './add.js'

/**
 * git-branches, the module (#2394): where a run works, made before anything is linked into it;
 * the branch the agent left its work on, read back once its turns are over; and the checkout
 * reclaimed once the record says how the run ended; a project removed with its files, the agents'
 * checkouts taken back (`cleanup.ts`). What it finds out is in the run's facts
 * (`RunFacts['git-branches']`), which the run's record keeps and a resume starts from. What needs
 * the person (`app.attention`): a run's work left uncommitted or never pushed, a project's folder
 * behind its remote, and a branch picked to start from that origin no longer has.
 */

/** What the module works with; the real one when absent. */
export interface GitBranchesDeps {
  git?: GitRunner
}

export function gitBranchesModule(deps: GitBranchesDeps = {}): ModuleDefinition {
  const git = deps.git ?? nodeGitRunner()
  return defineModule({
    name: 'git-branches',
    hooks: {
      'run.step': [
        { order: RunOrder.WORKSPACE, name: 'make the checkout', run: ctx => makeCheckout(ctx, deps.git ?? nodeGitRunner(ctx.env)) },
        { order: RunOrder.CONTEXT, name: 'tell the agent its projects', run: ctx => tellProjects(ctx, git) },
        { order: RunOrder.RECORD - 20, name: 'read the branch back', run: ctx => readBranch(ctx, git) },
        { order: RunOrder.CLEANUP, name: 'reclaim the checkout', run: ctx => reclaim(ctx, git) },
      ],
      // The runs' own folders and the repos they are given, for what starts, shows, sweeps and deletes the runs.
      'run.folder': runFolders(git),
      'run.repos': runRepos(git),
      'app.attention': (args, app) => attention(args, app, git),
      'app.lifecycle': {
        started: sweepScratches,
        // A project taken off the list with its files: the agents' checkouts go, under the reclaim rule.
        projectRemoved: (project, _app, { files }) => (files ? cleanup(project.dir, git) : undefined),
      },
    },
  })
}

export default gitBranchesModule()

/** How often the scratch folders waiting to go are looked at. */
const SCRATCHES_EVERY_MS = 60_000

/**
 * While the app runs, the scratch folders whose checkout went while something their session left
 * running used them go once nothing does (`scratch.ts`): any project's session's, as they are all
 * in the sessions home.
 */
function sweepScratches(app: Pick<AppContext, 'signal'>): void {
  let sweeping: Promise<unknown> = Promise.resolve()
  const once = (): void => {
    sweeping = sweeping.then(() => dropLeftScratches(sessionsHome())).catch((err: unknown) => console.log(`[openagent] the scratch folders left in use could not be swept: ${errorMessage(err)}`))
  }
  once()
  const timer = setInterval(once, SCRATCHES_EVERY_MS)
  timer.unref()
  app.signal.addEventListener('abort', () => clearInterval(timer), { once: true })
}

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
async function makeCheckout(ctx: RunContext, git: GitRunner): Promise<void> {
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
 * The command is this package's, `branches`, which every run's agent has on its PATH (the skills
 * module's step), a session with no project's too.
 */
async function tellProjects(ctx: RunContext, git: GitRunner): Promise<void> {
  const options = ctx.options['git-branches'] ?? {}
  // A session with no project is handed the person's projects (Any projects): the ones its options
  // name, else the list of projects on this computer, each whose folder is still here.
  const projects = options.projects ?? (ctx.project ? [] : await listedProjects(ctx.settings))
  if (projects.length === 0) return
  ctx.env[PROJECTS_ENV] = JSON.stringify(projects)
  ctx.env[SESSION_ENV] = ctx.id
  ctx.facts['git-branches'] = { ...ctx.facts['git-branches'], bringsIn: true }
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
async function readBranch(ctx: RunContext, git: GitRunner): Promise<void> {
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
async function reclaim(ctx: RunContext, git: GitRunner): Promise<void> {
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

/** How long what origin was found to have is kept, per project: the launcher asks what needs the person every few seconds. */
const ORIGIN_KEPT_MS = 60_000
const onOrigin = new Map<string, { at: number; branches: Promise<string[] | undefined> }>()

/**
 * What needs the person, as this module sees it: the work its runs left on this machine,
 * uncommitted or never pushed; a project's folder behind its remote's main branch, which a press
 * brings up (`attention.fix` `update-folder`); and, for the run the launcher
 * would start, a branch picked to start from that origin no longer has, so the person is told
 * above the box rather than by a run that fails to make its checkout. Origin is asked as an
 * account of OpenAgent's; where none reaches it, the clone's own copy counts, and a pick is not
 * doubted.
 */
async function attention(args: AttentionArgs, app: AppContext, git: GitRunner): Promise<AttentionItem[]> {
  const project = args.project
  // No project: the sessions that have none, whose work is all in their copies of repos.
  if (!project) return workLeft(undefined, app, git)
  const [origin, unpublished] = await Promise.all([originGit(project.dir, remote => app.gitAccess(remote), git).catch(() => undefined), workLeft(project, app, git)])
  const items: AttentionItem[] = [...unpublished]
  const behind = await syncProjectFolder(project.dir, { git, origin }).catch(() => undefined)
  if (behind) {
    items.push({
      kind: 'setup',
      scope: 'project',
      id: 'folder-behind',
      words: `This project’s folder is ${counted(behind.behind)} behind ${behind.branch}.`,
      detail: behind.reason,
      fix: { label: 'Pull', action: 'update-folder' },
    })
  }
  const options = args.options?.['git-branches']
  const pick = options?.base === undefined && options?.branch === undefined ? (await app.settings.get(START_FROM).catch(() => ({}) as Record<string, never>))[project.id] : undefined
  if (pick?.kind === 'published' && origin) {
    const known = onOrigin.get(project.dir)
    const read = known && Date.now() - known.at < ORIGIN_KEPT_MS ? known : { at: Date.now(), branches: branchesOnOrigin(project.dir, origin) }
    onOrigin.set(project.dir, read)
    const branches = await read.branches
    if (branches && !branches.includes(pick.branch)) {
      items.push({ kind: 'setup', scope: 'run', id: 'start-branch-gone', words: `The branch ${pick.branch} is no longer on origin.`, detail: 'Pick another branch to start from.' })
    }
  }
  return items
}

/**
 * How long what the runs left is taken as it stands, per project, while nothing it is read from
 * changed ({@link workStamp}): what no stamp sees is read again after it, behind the answer.
 */
const LEFT_KEPT_MS = 60_000
const left = new Map<string, Kept<AttentionItem[]>>()

/**
 * The project's finished runs whose work never left this machine (`unpublished.ts`), as items
 * waiting on the person, read from this package's own checkouts and branches; with no project, the
 * sessions that have none, by what they left in their copies of repos. Every list of what waits
 * asks it every few seconds, and reading it is a git process or more per run: it is read again only
 * once the runs or their repositories changed, and each copy of a repo only once it changed
 * (`keptRead`). A read that failed throws, so the project is not read whole, and is not kept.
 */
async function workLeft(project: ProjectRef | undefined, app: AppContext, git: GitRunner): Promise<AttentionItem[]> {
  const runs = await app.runs(project)
  return keptRead(left, project?.dir ?? '', await workStamp(project, runs), LEFT_KEPT_MS, () => readWorkLeft(project, runs, git))
}

async function readWorkLeft(project: ProjectRef | undefined, runs: RunSummary[], git: GitRunner): Promise<AttentionItem[]> {
  const own = project ? await unpublishedRuns(runs, (branches, from) => readBranchesAhead(project.dir, branches, git, from, checkout => uncommittedLeft(checkout, runs, git))) : new Map<string, Unpublished>()
  // A session's mark counts its copies of other repositories too.
  const all = await withCopies(own, runs, runId => sessionCopies(runId), (runId, repo) => copyWork(project?.dir ?? '', runId, repo, git))
  return unpublishedItems(runs, all)
}

/** How many files each run's checkout left uncommitted, by its folder. */
const uncommittedRead = new Map<string, Kept<number>>()

/**
 * How many files the checkout of one of `runs` left uncommitted, asked of git again only once its
 * run went on or the checkout's own git files changed (`keptRead`). A project keeps the checkout of
 * every run that committed nothing for a week, over a hundred of them with automations at work, and
 * a `git status` in each, at every ref written anywhere in the repository, held every page for
 * seconds: each git started holds the daemon while it forks.
 */
async function uncommittedLeft(checkout: string, runs: readonly RunSummary[], git: GitRunner): Promise<number> {
  const read = (): Promise<number> => uncommittedNow(checkout, git)
  const stamp = await checkoutStamp(checkout)
  if (stamp === undefined) return read()
  const id = agentIdFromWorktreeDir(basename(checkout))
  const run = runs.find(one => one.id === id)
  return keptRead(uncommittedRead, checkout, `${JSON.stringify([run?.status, run?.promptedAt, run?.endedAt])}\n${stamp}`, CHECKOUT_KEPT_MS, read, () => inTurn(read))
}

/** The last read made behind an answer: the next one starts after it. */
let behind: Promise<unknown> = Promise.resolve()

/** `read` once the reads asked before it are done: every checkout is due at the same time, and their gits started together would hold the daemon for seconds. */
function inTurn<T>(read: () => Promise<T>): Promise<T> {
  const turn = behind.then(read)
  behind = turn.catch(() => undefined)
  return turn
}

/** What each session's copy of a repo holds, by its folder. */
const copiesRead = new Map<string, Kept<CopyWork | undefined>>()

/**
 * How long a finished session's checkout, or its copy of a repo, is taken as it stands while its
 * git files did not change: its files are seldom changed by hand, and reading a copy is about 15
 * git processes, started together for every copy once they are all due.
 */
const CHECKOUT_KEPT_MS = 5 * 60_000

/** What a session's copy of a repo holds (`readHandoff`), read again only once its repository changed (`keptRead`). */
async function copyWork(root: string, runId: string, repo: string, git: GitRunner): Promise<CopyWork | undefined> {
  const folder = join(sessionFolder(sessionsHome(), runId), repo)
  const read = async (): Promise<CopyWork | undefined> => {
    const at = await workAt(root, runId, undefined, repo, { git })
    return at ? ((await readHandoff(at, git)) ?? undefined) : undefined
  }
  const stamp = await repositoryStamp(folder)
  return stamp === undefined ? read() : keptRead(copiesRead, folder, stamp, CHECKOUT_KEPT_MS, read)
}

/**
 * What {@link workLeft} is read from, as it stands: each run as the items say it (whether it
 * works, its branch, its pull requests, its name), the project's repository (its refs, its
 * remotes), and the checkout of each run that is not working, the project's and each copy of a
 * repo a session has: its HEAD and its index.
 */
async function workStamp(project: ProjectRef | undefined, runs: readonly RunSummary[]): Promise<string> {
  const said = runs.map(run => [run.id, run.status, run.branch, run.startedAt, run.endedAt, run.pr, run.copyPrs, run.options?.['git-branches'], run.facts?.['git-branches']?.baseCommit, run.facts?.['git-branches']?.setAside, runName(run)])
  const finished = new Set(runs.flatMap(run => (run.status === 'working' ? [] : [run.id])))
  const checkouts = project ? (await worktreeDirEntries(project.dir)).filter(entry => finished.has(entry.agentId)).map(entry => entry.path) : []
  const copies = await Promise.all(
    runs.filter(run => finished.has(run.id) && (run.options?.['git-branches']?.repos?.length ?? 0) > 0).map(async run => (await sessionCopies(run.id).catch(() => [])).map(repo => join(sessionFolder(sessionsHome(), run.id), repo))),
  )
  const repos = [...(project ? [project.dir] : []), ...copies.flat()]
  // The refs are the project's, stamped once with it: a checkout's own stamp leaves them out.
  const stamps = await Promise.all([...repos.map(async repo => `${repo}\n${(await repositoryStamp(repo)) ?? '-'}`), ...checkouts.map(async checkout => `${checkout}\n${(await checkoutStamp(checkout)) ?? '-'}`)])
  return `${JSON.stringify(said)}\n${stamps.join('\n')}`
}

/** `1 commit`, `1,863 commits`. */
function counted(n: number): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'commit' : 'commits'}`
}
