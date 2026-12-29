import { basename, join } from 'node:path'
import { nodeGitRunner } from './git.js'
import { type GitRunner, repositoryStamp } from '@openagt/git'
import { START_FROM, defineModule, type ModuleDefinition, type ProjectRef, runName, type RunSummary } from '@openagt/hooks'
import { sessionsHome } from '@openagt/local-data'
import type { AppContext, AttentionArgs, AttentionItem, UiPlugin } from '@openagt/ui/plugin'
import { agentIdFromWorktreeDir } from './branch-names.js'
import { readBranchesAhead, uncommittedNow } from './branch-ahead.js'
import { checkoutStamp } from './branch-state.js'
import { cleanup } from './cleanup.js'
import { syncProjectFolder } from './folder-behind.js'
import { branchesOnOrigin } from './origin-branches.js'
import { originGit } from './origin-git.js'
import { gitAccountsOf } from './plugin.js'
import { unpublishedItems, unpublishedRuns, withCopies, type CopyWork, type Unpublished } from './unpublished.js'
import { readHandoff, sessionCopies, workAt } from './handoff.js'
import { worktreeDirEntries } from './worktree.js'
import { sessionFolder } from './sessions.js'
import { keptRead, type Kept } from './kept-read.js'

/**
 * git-branches, the module (#2394): the agents' checkouts of a project taken back as it is removed
 * with its files (`cleanup.ts`); and what needs the person (`ui.attention`): a run's work left
 * uncommitted or never pushed, a project's folder behind its remote, and a branch picked to start
 * from that origin no longer has. What a run does with git is `in-run.ts`'s, which sessions calls.
 */

/** What the module works with; the real one when absent. */
export interface GitBranchesDeps {
  git?: GitRunner
}

export function gitBranchesModule(deps: GitBranchesDeps = {}): ModuleDefinition & UiPlugin {
  const git = deps.git ?? nodeGitRunner()
  return defineModule<UiPlugin>({
    name: 'git-branches',
    ui: {
      attention: (args, app) => attention(args, app, git),
      // A project taken off the list with its files: the agents' checkouts go, under the reclaim rule.
      lifecycle: { projectRemoved: (project, _app, { files }) => (files ? cleanup(project.dir, git) : undefined) },
    },
  })
}

export default gitBranchesModule()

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
  const [origin, unpublished] = await Promise.all([originGit(project.dir, gitAccountsOf(app.hooks).git, git).catch(() => undefined), workLeft(project, app, git)])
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
