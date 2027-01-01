import { basename, join } from 'node:path'
import { START_FROM } from './start-from.js'
import { readHandoff, sessionCopies, workAt } from './handoff.js'
import { originGit } from './origin-git.js'
import { syncProjectFolder } from './folder-behind.js'
import { cleanupCopies } from './cleanup.js'
import { copyStamp } from './branch-state.js'
import { sessionIdFromFolder, projectCopies, sessionFolder } from '@openagt/sessions/folder'
import { readBranchesAhead, uncommittedNow } from './branch-ahead.js'
import { nodeGitRunner, repositoryStamp, type GitRunner } from '@openagt/git'
import type { ProjectRef } from '@openagt/plugins'
import { sessionsOf, sessionName, type SessionOptions, type SessionSummary } from '@openagt/sessions'
import { sessionsHome } from '@openagt/local-data'
import type { AppContext, AttentionArgs, AttentionItem, UiPlugin } from '@openagt/ui/plugin'
import { branchesOnOrigin } from './origin-branches.js'
import { gitAccountsOf } from '@openagt/git/plugin'
import { unpublishedItems, unpublishedSessions, withCopies, type CopyWork, type Unpublished } from './unpublished.js'
import { keptRead, type Kept } from './kept-read.js'

/**
 * git-branches' part of the dashboard: the sessions' copies of a project taken back as it is removed
 * with its files (`cleanupCopies`); and what needs the person (`ui.attention`): a session's work left
 * uncommitted or never pushed, a project's folder behind its remote, and a branch picked to start
 * from that origin no longer has. `git`, for a test.
 */
export function inDashboard(git: GitRunner = nodeGitRunner()): UiPlugin['ui'] {
  return {
    attention: (args, app) => attention(args, app, git),
    // A project removed from the list with its files: the sessions' copies go, under the reclaim rule.
    lifecycle: { projectRemoved: (project, _app, { files }) => (files ? cleanupCopies(project.dir, git) : undefined) },
  }
}

/** How long what origin was found to have is kept, per project: the launcher asks what needs the person every few seconds. */
const ORIGIN_KEPT_MS = 60_000
const onOrigin = new Map<string, { at: number; branches: Promise<string[] | undefined> }>()

/**
 * What needs the person, as this module sees it: the work its sessions left on this computer,
 * uncommitted or never pushed; a project's folder behind its remote's main branch, which a press
 * brings up (`attention.fix` `update-folder`); and, for the session the launcher
 * would start, a branch picked to start from that origin no longer has, so the person is told
 * above the box rather than by a session that fails to make its copy. Origin is asked as an
 * account of OpenAgent's; where none reaches it, the clone's own copy counts, and a pick is not
 * doubted.
 */
async function attention(args: AttentionArgs, app: AppContext, git: GitRunner): Promise<AttentionItem[]> {
  const project = args.project
  // No project: the sessions that have none, whose work is all in their copies of repos.
  if (!project) return workLeft(undefined, app, git)
  const [origin, unpublished] = await Promise.all([originGit(project.dir, gitAccountsOf(app.plugins).git, git).catch(() => undefined), workLeft(project, app, git)])
  const items: AttentionItem[] = [...unpublished]
  const behind = await syncProjectFolder(project.dir, { git, origin }).catch(() => undefined)
  if (behind) {
    items.push({
      kind: 'setup',
      scope: 'project',
      id: 'folder-behind',
      words: `This project’s folder is ${counted(behind.behind)} behind origin/${behind.branch}.`,
      detail: behind.reason,
      fix: { label: 'Pull', action: 'update-folder' },
    })
  }
  const picked: SessionOptions | undefined = args.options
  const options = picked?.['git-branches']
  const pick = options?.base === undefined && options?.branch === undefined ? (await app.settings.get(START_FROM).catch(() => ({}) as Record<string, never>))[project.id] : undefined
  if (pick?.kind === 'published' && origin) {
    const known = onOrigin.get(project.dir)
    const read = known && Date.now() - known.at < ORIGIN_KEPT_MS ? known : { at: Date.now(), branches: branchesOnOrigin(project.dir, origin) }
    onOrigin.set(project.dir, read)
    const branches = await read.branches
    if (branches && !branches.includes(pick.branch)) {
      items.push({ kind: 'setup', scope: 'session', id: 'start-branch-gone', words: `The branch ${pick.branch} is no longer on origin.`, detail: 'Pick another branch to start from.' })
    }
  }
  return items
}

/**
 * How long what the sessions left is taken as it stands, per project, while nothing it is read from
 * changed ({@link workStamp}): what no stamp sees is read again after it, behind the answer.
 */
const LEFT_KEPT_MS = 60_000
const left = new Map<string, Kept<AttentionItem[]>>()

/**
 * The project's finished sessions whose work never left this computer (`unpublished.ts`), as items
 * waiting on the person, read from this package's own copies and branches; with no project, the
 * sessions that have none, by what they left in their copies of repos. Every list of what waits
 * asks it every few seconds, and reading it is a git process or more per session: it is read again only
 * once the sessions or their repositories changed, and each copy of a repo only once it changed
 * (`keptRead`). A read that failed throws, so the project is not read whole, and is not kept.
 */
async function workLeft(project: ProjectRef | undefined, app: AppContext, git: GitRunner): Promise<AttentionItem[]> {
  const sessions = await sessionsOf(app.plugins).list(project)
  return keptRead(left, project?.dir ?? '', await workStamp(project, sessions), LEFT_KEPT_MS, () => readWorkLeft(project, sessions, git))
}

async function readWorkLeft(project: ProjectRef | undefined, sessions: SessionSummary[], git: GitRunner): Promise<AttentionItem[]> {
  const own = project ? await unpublishedSessions(sessions, (branches, from) => readBranchesAhead(project.dir, branches, git, from, copy => uncommittedLeft(copy, sessions, git))) : new Map<string, Unpublished>()
  // A session's mark counts its copies of other repositories too.
  const all = await withCopies(own, sessions, sessionId => sessionCopies(sessionId), (sessionId, repo) => copyWork(project?.dir ?? '', sessionId, repo, git))
  return unpublishedItems(sessions, all)
}

/** How many files each session's copy left uncommitted, by its folder. */
const uncommittedRead = new Map<string, Kept<number>>()

/**
 * How many files the copy of one of `sessions` left uncommitted, asked of git again only once its
 * session went on or the copy's own git files changed (`keptRead`). A project keeps the copy of
 * every session that committed nothing for a week, over a hundred of them with automations at work, and
 * a `git status` in each, at every ref written anywhere in the repository, held every page for
 * seconds: each git started holds OpenAgent while it forks.
 */
async function uncommittedLeft(copy: string, sessions: readonly SessionSummary[], git: GitRunner): Promise<number> {
  const read = (): Promise<number> => uncommittedNow(copy, git)
  const stamp = await copyStamp(copy)
  if (stamp === undefined) return read()
  const id = sessionIdFromFolder(basename(copy))
  const session = sessions.find(one => one.id === id)
  return keptRead(uncommittedRead, copy, `${JSON.stringify([session?.status, session?.promptedAt, session?.endedAt])}\n${stamp}`, COPY_KEPT_MS, read, () => inTurn(read))
}

/** The last read made behind an answer: the next one starts after it. */
let behind: Promise<unknown> = Promise.resolve()

/** `read` once the reads asked before it are done: every copy is due at the same time, and their gits started together would hold OpenAgent for seconds. */
function inTurn<T>(read: () => Promise<T>): Promise<T> {
  const turn = behind.then(read)
  behind = turn.catch(() => undefined)
  return turn
}

/** What each session's copy of a repo holds, by its folder. */
const copiesRead = new Map<string, Kept<CopyWork | undefined>>()

/**
 * How long a finished session's copy, or its copy of a repo, is taken as it stands while its
 * git files did not change: its files are seldom changed by hand, and reading a copy is about 15
 * git processes, started together for every copy once they are all due.
 */
const COPY_KEPT_MS = 5 * 60_000

/** What a session's copy of a repo holds (`readHandoff`), read again only once its repository changed (`keptRead`). */
async function copyWork(root: string, sessionId: string, repo: string, git: GitRunner): Promise<CopyWork | undefined> {
  const folder = join(sessionFolder(sessionsHome(), sessionId), repo)
  const read = async (): Promise<CopyWork | undefined> => {
    const at = await workAt(root, sessionId, undefined, repo, { git })
    return at ? ((await readHandoff(at, git)) ?? undefined) : undefined
  }
  const stamp = await repositoryStamp(folder)
  return stamp === undefined ? read() : keptRead(copiesRead, folder, stamp, COPY_KEPT_MS, read)
}

/**
 * What {@link workLeft} is read from, as it stands: each session as the items say it (whether it
 * works, its branch, its pull requests, its name), the project's repository (its refs, its
 * remotes), and the copy of each session that is not working, the project's and each copy of a
 * repo a session has: its HEAD and its index.
 */
async function workStamp(project: ProjectRef | undefined, sessions: readonly SessionSummary[]): Promise<string> {
  const said = sessions.map(session => [session.id, session.status, session.branch, session.startedAt, session.endedAt, session.pr, session.copyPrs, session.options?.['git-branches'], session.facts?.['git-branches']?.baseCommit, session.facts?.['git-branches']?.setAside, sessionName(session)])
  const finished = new Set(sessions.flatMap(session => (session.status === 'working' ? [] : [session.id])))
  const own = project ? (await projectCopies(project.dir)).filter(entry => finished.has(entry.sessionId)).map(entry => entry.path) : []
  const copies = await Promise.all(
    sessions.filter(session => finished.has(session.id) && (session.options?.['git-branches']?.repos?.length ?? 0) > 0).map(async session => (await sessionCopies(session.id).catch(() => [])).map(repo => join(sessionFolder(sessionsHome(), session.id), repo))),
  )
  const repos = [...(project ? [project.dir] : []), ...copies.flat()]
  // The refs are the project's, stamped once with it: a copy's own stamp leaves them out.
  const stamps = await Promise.all([...repos.map(async repo => `${repo}\n${(await repositoryStamp(repo)) ?? '-'}`), ...own.map(async copy => `${copy}\n${(await copyStamp(copy)) ?? '-'}`)])
  return `${JSON.stringify(said)}\n${stamps.join('\n')}`
}

/** `1 commit`, `1,863 commits`. */
function counted(n: number): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'commit' : 'commits'}`
}
