import { realpathSync } from 'node:fs'
import { sessionFolder, worktreePath, type GitBranchesFacts } from '@openagt/sessions/folder'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { COPY_READY_ENV, copyStart, forkBehindLine, foundCopies, localBranches } from '@openagt/git-branches'
import { anyOwner, sameLogin, type TeamCaller } from '@openagt/team'
import { sessionsHome } from '@openagt/local-data'
import type { GitHostFacts, GitHostOptions, Publish } from '@openagt/sessions'
import type { PullRequest } from '@openagt/sessions'
import { errorMessage, nodeGitRunner, type GitRunner } from '@openagt/git'
import { openedByAccount } from './pulls.js'
import { accountLogins, accountsRoot, readFacts, sessionEnv } from './accounts.js'
import { loginsFor, teamLogin } from './team.js'
import { nodeGhRunner } from './gh.js'
import { homeUrlFor } from './home.js'
import { keptForksIn, needsWorkflowScope, pushTarget, type PushTarget } from './fork.js'
import { listRequests } from './requests.js'
import { branchesWorked } from './left-branches.js'
import { keptByCopy } from './copy-requests.js'
import { isRequestOf, openedNoteIn, readOpened } from './opened.js'
import { accountNamed, tokenOf } from './working-account.js'

// GitHub's part of a session (`in-session.ts` has it done at its moments): the account the session works as, first of all; where its
// branch goes, for an account that cannot write to the project; and the pull request its branch has,
// read back once the branch is. Each is given what it needs to know of the session, and answers what it
// found out: that goes in the session's facts (`SessionFacts.github`), which the session's record
// keeps. What its agent is told is `co-authors.ts`'s and `session-link.ts`'s.

/** One of OpenAgent's GitHub accounts, as a session works as it: its login, and what the session's environment gets for it. */
export interface WorkingAs {
  login: string
  env: Record<string, string>
}

/** Where a session's commits are made, and go as its account: its project's repository, or a session's own folder, with the copies of its repos. */
export type CommitsIn = { project?: string; session: string }

/** What GitHub's part of a session works with; the real one when absent. */
export interface GithubSessionDeps {
  /** The newest pull request whose head is `branch` in the project at `dir`, open or closed, with its head commit; none when there is none, or GitHub cannot say. */
  requestOfBranch?: (dir: string, branch: string) => Promise<(PullRequest & { head?: string }) | undefined>
  /** The pull request `number` of the project at `dir`, with its head commit; none when GitHub cannot say. */
  requestNumbered?: (dir: string, number: number) => Promise<(PullRequest & { head?: string }) | undefined>
  /** The pull requests of the project at `dir` opened at or after `since` from any of `branches`, by `author` when one is given, oldest first, each with its branch; none where GitHub cannot say. */
  requestsOpened?: (dir: string, query: { branches: readonly string[]; since: string; author?: string }) => Promise<(PullRequest & { branch?: string })[]>
  /** The branches the session `sessionId` worked on since a time, its checkout at `dir` (`left-branches.ts`). */
  branchesWorked?: (dir: string, since: string, sessionId: string) => Promise<string[]>
  /** Whether the repository at `dir` is on GitHub. */
  onGithub?: (dir: string) => Promise<boolean>
  /** OpenAgent's account `user`, else the one sessions use, as a session in the repository at `dir` works as it, its commits made in `commitsIn`; throws when OpenAgent has no such account. */
  workAs?: (dir: string, user: string | undefined, commitsIn: CommitsIn) => Promise<WorkingAs>
  /** Where the checkout at `cwd` pushes as the account in `env`, its fork made ready where the account cannot write to the project (`fork.ts`). */
  pushTarget?: (cwd: string, env: Record<string, string>) => Promise<PushTarget>
}

/** Whether the repository at `dir` is on GitHub. */
export const isOnGithub = async (dir: string): Promise<boolean> => (await homeUrlFor(dir).catch(() => undefined)) !== undefined

/** Where the checkout at `cwd` pushes as the account in `env`. The account's fork is kept in its folder from one session to the next (`KeptForks`): the person's own login has none. */
export const pushTargetAs = (cwd: string, env: Record<string, string>): Promise<PushTarget> => pushTarget(cwd, { env, git: nodeGitRunner(env), point: true, ...(env['GH_CONFIG_DIR'] ? { kept: keptForksIn(env['GH_CONFIG_DIR']) } : {}) })

/** OpenAgent's account `user`, else the one sessions use, with the token GitHub said is its own, and its name on the commits made in `commitsIn`. */
async function openagentAccount(dir: string, user: string | undefined, commitsIn: CommitsIn): Promise<WorkingAs> {
  const gh = nodeGhRunner()
  const { login, dir: home } = await accountNamed(user, dir, gh, process.env)
  return { login, env: sessionEnv(await tokenOf(login, home, dir, gh), home, readFacts(home), process.env, await gitDirsOf(commitsIn)) }
}

/**
 * The git directories of `commitsIn`, as git's `gitdir:` matches them, by their real path: a
 * project's own (its common directory, its main checkout's) and its worktrees' (in it), the session's
 * among them; and every repository in the session's folder, where its copies of repos are. A repository elsewhere, such as one a
 * test makes in the temporary folder, is not among them, and commits as its own config says.
 */
export async function gitDirsOf(commitsIn: CommitsIn): Promise<string[]> {
  const session = [`${realPath(sessionFolder(sessionsHome(), commitsIn.session))}/**`]
  if (commitsIn.project === undefined) return session
  const common = realpathSync((await nodeGitRunner()(['rev-parse', '--path-format=absolute', '--git-common-dir'], commitsIn.project)).trim())
  return [common, `${common}/**`, ...session]
}

/** `path` with its links resolved, as far as it exists: a session's folder is made after its account is picked. */
function realPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(realPath(parent), basename(path))
  }
}

/** The session {@link pushToFork} makes ready to push. */
export interface PushesFrom {
  /** How far it takes its work. */
  publish?: Publish | undefined
  /** The project it is in; none for a session with no project. */
  project?: { dir: string } | undefined
  /** Its checkout of the project. */
  workspace?: string | undefined
  /** Its copies of repos, made as it starts. */
  copies?: GitBranchesFacts['copies'] | undefined
  /** What its account gave its environment. */
  env: Readonly<Record<string, string>>
}

/**
 * A session told to publish (its Auto level is a branch, a pull request or a merge) whose account cannot write to the project
 * pushes to the account's fork, made ready now: the session of vikejs/vike as brillout-agent pushed to the project, was
 * refused, and ended with no pull request. Its checkout pushes there from here on, and its pull request goes from there.
 * Where that could not be settled (GitHub not reached, a fork that cannot be made ready), the session is told what failed; its
 * push then says why. So do its copies of repos on GitHub, the ones made as it starts, and the ones its agent brings in
 * later (`branches add`, made ready with `github fork` as they are copied in): a session started with "Any projects" that
 * copied vike in pushed to vikejs/vike, and was refused.
 */
export async function pushToFork({ publish, project, workspace, copies, env }: PushesFrom, { onGithub = isOnGithub, pushTarget: forkFor = pushTargetAs }: GithubSessionDeps = {}): Promise<{ env: Record<string, string>; tell: string[] }> {
  if (publish !== 'branch' && publish !== 'pr' && publish !== 'merge') return { env: {}, tell: [] }
  // A project its agent brings in later (`branches add`) is made ready the same way, as it is copied in, before the agent works in it.
  const ready = { [COPY_READY_ENV]: JSON.stringify([[process.execPath, GITHUB_BIN, 'fork']]) }
  const tell: string[] = []
  const settle = async (checkout: string, copy?: string): Promise<void> => void tell.push(...whereTo(await forkFor(checkout, { ...env, ...ready }), env['GH_CONFIG_DIR'], copy))
  if (project && workspace && (await onGithub(project.dir))) await settle(workspace)
  // Its copies of repos are checkouts of its own as well: a session started with "Any projects" works in them alone.
  for (const copy of copies?.made ?? []) {
    const dir = join(copies!.folder, copy.name)
    if (await onGithub(dir)) await settle(dir, copy.name)
  }
  return { env: ready, tell }
}

/** What the agent is told, with its prompt, of where its branch goes, or why it cannot go to a fork: of the project's checkout, or of its copy `copy`. */
function whereTo(target: PushTarget, ghConfigDir: string | undefined, copy?: string): string[] {
  if (!target.ok) return [`Where your pushes ${copy !== undefined ? `from ${copy} ` : ''}go could not be settled: ${target.error}.`]
  if (target.fork === undefined) return []
  const its = copy !== undefined ? `${copy}, your copy of a repo` : 'this project'
  return [
    `Your GitHub account cannot write to ${its}: your pushes ${copy !== undefined ? 'from it ' : ''}go to its fork ${target.fork}, and your pull request goes from there into the ${copy !== undefined ? 'repository' : 'project'}.`,
    // A fork left behind: said with why, its push refused until it is brought up.
    ...(target.behind === undefined ? [] : [needsWorkflowScope(target.behind) ? `Your push to it will be refused: ${forkBehindLine(target.fork, ghConfigDir)}.` : `The fork could not be brought up to the ${copy !== undefined ? 'repository' : 'project'}: ${target.behind}.`]),
  ]
}

/** This package's command, beside `dist/`: what a copy brought in later is made ready with. */
const GITHUB_BIN = fileURLToPath(new URL('../bin/github', import.meta.url))

/** The session {@link workAsAccount} finds the account of. */
export interface WorksAs {
  id: string
  /** The project it is in; none for a session with no project. */
  project?: { dir: string } | undefined
  options?: GitHostOptions | undefined
  /** On a computer shared by a team, who it is for. */
  caller?: TeamCaller | undefined
  /** It works in the project's own folder. */
  inFolder?: boolean
  /** The account the Default profile names, for a session none was picked for. It may be one this computer no longer has. */
  defaultLogin?: string | undefined
}

/**
 * The session works as one of OpenAgent's GitHub accounts, never the person's own login: the one
 * picked for it (`options.github.account`, that of a profile picked for it among them), else the
 * one the Default profile names, else the account sessions use. What its
 * environment gets for it is the session's from then on, its agent's and its own git's, and its login
 * goes on its record; nothing is answered for a session that works as none. The repository that decides is the project's: a project on no GitHub
 * repository works as no account of this module's, and one picked an account there is refused. A
 * session with no project works as its account whatever its repos, and with none: its folder is on
 * no host, and it may reach GitHub all the same (a clone, a new repository, the person's pull
 * requests). With no account picked and none OpenAgent has, such a session goes on as no account:
 * it may need none. An account picked for the session that cannot be worked as is refused, rather than
 * run as someone else; the Default profile's that this computer no longer has gives way to the
 * account sessions use.
 */
export async function workAsAccount({ id, project, options, caller, inFolder = false, defaultLogin }: WorksAs, { onGithub = isOnGithub, workAs = openagentAccount }: GithubSessionDeps = {}): Promise<WorkingAs | undefined> {
  const picked = options?.account
  if (project && !(await onGithub(project.dir))) {
    if (picked !== undefined) throw new Error(`This session is set to work as @${picked} on GitHub, but its project is not on GitHub.`)
    return undefined
  }
  // A session's own folder is made after its account is picked: gh is asked in the person's home folder.
  const dir = project?.dir ?? homedir()
  const commitsIn: CommitsIn = { ...(project ? { project: project.dir } : {}), session: id }
  const kept = picked === undefined ? defaultLogin : undefined
  // On a computer shared by a team, the session works as an account of its person's, or a shared one (team.ts): never someone else's,
  // but the account a call on GitHub named, which may be another teammate's (`calledAs` chose it). A guest's session goes on as
  // the computer's own does.
  if (caller && !caller.guest) {
    const all = accountLogins(accountsRoot(process.env))
    if (picked !== undefined && options?.calledOn !== undefined) {
      const called = all.find(login => sameLogin(login, picked))
      if (called === undefined) throw new Error(`This session answers a mention of @${picked} on GitHub, but this computer no longer has that account.`)
      return workAs(dir, called, commitsIn)
    }
    const keptOk = kept !== undefined && loginsFor(caller, all).includes(kept) ? kept : undefined
    const login = teamLogin(caller, picked ?? keptOk, all)
    if (login === undefined) {
      if (!project) return undefined
      throw new Error(`You have no GitHub account on this computer: add yours in Settings › Accounts, or ask ${anyOwner(caller.owners)} to share one.`)
    }
    // Its commits are the account's, as with no team: the person who asked did not write them.
    return workAs(dir, login, commitsIn)
  }
  try {
    return await workAs(dir, picked ?? kept, commitsIn).catch(err => (kept !== undefined ? workAs(dir, undefined, commitsIn) : Promise.reject(err)))
  } catch (err) {
    // One that works in the project's folder publishes nothing, so it needs no account: it goes on as the person's own git does.
    if ((!project || inFolder) && picked === undefined) return undefined
    throw new Error(picked !== undefined ? `This session is set to work as @${picked} on GitHub, but that account cannot be used: ${errorMessage(err)}` : errorMessage(err))
  }
}

/** The newest pull request of a branch on GitHub; none for a project that is not on GitHub. */
async function branchRequest(dir: string, branch: string): Promise<(PullRequest & { head?: string }) | undefined> {
  if ((await homeUrlFor(dir).catch(() => undefined)) === undefined) return undefined
  const [newest] = await listRequests(dir, { branch })
  return newest ? { number: newest.number, url: newest.url, ...(newest.head ? { head: newest.head } : {}) } : undefined
}

/** The requests of the project at `dir` opened since a time from any of these branches, oldest first; none for a project that is not on GitHub. */
async function requestsOpenedOn(dir: string, { branches, since, author }: { branches: readonly string[]; since: string; author?: string }): Promise<(PullRequest & { branch: string })[]> {
  if ((await homeUrlFor(dir).catch(() => undefined)) === undefined) return []
  const listed = await listRequests(dir, { since })
  return listed
    .filter(pr => branches.includes(pr.branch) && openedByAccount(pr.author, author))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(pr => ({ number: pr.number, url: pr.url, branch: pr.branch }))
}

/** The session {@link readRequest} reads the pull requests of. */
export interface RequestsOf {
  id: string
  /** The project it is in; none for a session with no project. */
  project?: { dir: string } | undefined
  /** The folder it worked in; none when its checkout was never made. */
  workspace?: string | undefined
  /** It worked in the project's own folder. */
  inFolder?: boolean
  /** The thread on GitHub whose call started it (`GitHostOptions.calledOn`). */
  calledOn?: string | undefined
  /** Where its work is: its branch, the commit that was made at, and its copies of repos. */
  work?: Pick<GitBranchesFacts, 'branch' | 'baseCommit' | 'copies'> | undefined
  /** What is known already: the account it works as, and the requests its record names. */
  known?: GitHostFacts | undefined
}

/**
 * The pull request the agent opened, if any, read back off the branch the session's work is on; a
 * session with no branch has none. The session's request and the ones it opened before: a request other
 * than the session's puts that one among the earlier ones, each once, and never the session's own, so work
 * moved back to a branch takes its request back. The requests it opened on branches it left on the
 * way (`leftOn`: a session sent one task after another, each on a branch of its own, all in one
 * session) are earlier ones too, oldest first. The earlier ones are said whenever the session has had any,
 * so a list emptied by the work moving back is said too. Then the ones it opened from anywhere
 * else, which it noted as it opened them ({@link readNotedRequests}). `since` is when the agent
 * started in this process, none when it never did: the requests it opened are the ones opened since.
 * What is known of the session, with what was read; `known` as it is when nothing was.
 */
export async function readRequest(session: RequestsOf, since: string | undefined, deps: GithubSessionDeps = {}): Promise<GitHostFacts | undefined> {
  const { requestOfBranch = branchRequest, requestNumbered = numberedRequest, requestsOpened = requestsOpenedOn, branchesWorked: leftOf = branchesWorked } = deps
  const author = session.known?.account
  const opened = (dir: string, branches: readonly string[]): Promise<CopyRequest[]> =>
    since === undefined || branches.length === 0 ? Promise.resolve([]) : requestsOpened(dir, { branches, since, ...(author !== undefined ? { author } : {}) }).catch(() => [])
  /** The requests the session's agent opened on the other branches it worked on since it started: a session sent one task after another opens one on each. */
  const leftOn = async (dir: string, branch: string): Promise<PullRequest[]> => {
    if (since === undefined || session.workspace === undefined) return []
    const branches = await leftOf(session.workspace, since, session.id).catch(() => [])
    return (await opened(dir, branches.filter(name => name !== branch))).map(({ number, url }) => ({ number, url }))
  }
  /** The requests the session's agent opened since it started from any branch of its copy at `dir`: a copy is the session's alone, and a second branch made in it (`branches create`) is the agent's (#2577). */
  const openedInCopy = async (dir: string): Promise<CopyRequest[]> => (since === undefined ? [] : opened(dir, await localBranches(dir)))
  let known = await readCopyRequests(session, requestOfBranch, openedInCopy)
  known = await readProjectRequest({ ...session, known }, requestOfBranch, requestNumbered, leftOn)
  return readNotedRequests({ ...session, known })
}

/**
 * The project's request of the session's branch, and the ones it opened before: see {@link readRequest}. A branch with no
 * request of its own name, on a session whose record names none yet, has the request the session was called on when its work is
 * on it ({@link requestCalledOn}).
 */
async function readProjectRequest(session: RequestsOf, requestOfBranch: NonNullable<GithubSessionDeps['requestOfBranch']>, requestNumbered: NonNullable<GithubSessionDeps['requestNumbered']>, leftOn: (dir: string, branch: string) => Promise<PullRequest[]>): Promise<GitHostFacts | undefined> {
  const branch = session.work?.branch
  if (branch === undefined || !session.project) return session.known
  const { dir } = session.project
  const before = session.known ?? {}
  const [pr, left] = await Promise.all([requestOfBranch(dir, branch).catch(() => undefined), leftOn(dir, branch)])
  let named = before.pr
  let earlier = before.earlierPrs ?? []
  if (pr && named && pr.url !== named.url) earlier = [...earlier, { number: named.number, url: named.url }]
  if (pr) named = pr
  if (!named) named = await requestCalledOn(session, dir, branch, requestNumbered)
  earlier = [...earlier, ...left]
  earlier = earlier.filter((one, at) => one.url !== named?.url && earlier.findIndex(other => other.url === one.url) === at)
  return {
    ...(before.account !== undefined ? { account: before.account } : {}),
    ...(named ? { pr: named } : {}),
    ...(before.earlierPrs !== undefined || earlier.length > 0 ? { earlierPrs: earlier } : {}),
    ...(before.copyPrs !== undefined ? { copyPrs: before.copyPrs } : {}),
  }
}

/**
 * The pull request the session was called on, when the session's work is on it: a contributor's, from a fork that lets the
 * project's maintainers push to it, which the session pushed to by its address (`editableForkLine` in github-auto-reply).
 * Its branch has no request of its own name, and git keeps no ref of a push to an address, so its commits read as never
 * pushed, a week after the request merged (#2982). The request is the session's when its head holds the branch's last
 * commit, and that commit is not in the one the branch was made at: commits the session made on top and could not push still
 * wait on the person, and a branch with no commit past where it was made holds none of the session's work, though the request
 * may hold that commit.
 */
async function requestCalledOn({ calledOn: called, work }: RequestsOf, dir: string, branch: string, requestNumbered: NonNullable<GithubSessionDeps['requestNumbered']>, git: GitRunner = nodeGitRunner()): Promise<PullRequest | undefined> {
  if (called === undefined || !isRequestOf(called, await homeUrlFor(dir).catch(() => undefined))) return undefined
  const number = Number(/\/pull\/(\d+)/.exec(called)?.[1])
  const pr = Number.isSafeInteger(number) ? await requestNumbered(dir, number).catch(() => undefined) : undefined
  if (!pr?.head) return undefined
  const holds = (later: string) => git(['merge-base', '--is-ancestor', branch, later], dir).then(() => true, () => false)
  const start = work?.baseCommit
  if (!(await holds(pr.head)) || (start !== undefined && (await holds(start)))) return undefined
  return { number: pr.number, url: pr.url }
}

/** The project's request `number`, with its head commit, as gh says it; none for an answer that names none. */
async function numberedRequest(dir: string, number: number): Promise<(PullRequest & { head?: string }) | undefined> {
  const view = JSON.parse(await nodeGhRunner()(['pr', 'view', String(number), '--json', 'number,url,headRefOid'], dir)) as { number?: unknown; url?: unknown; headRefOid?: unknown }
  if (typeof view.number !== 'number' || typeof view.url !== 'string') return undefined
  return { number: view.number, url: view.url, ...(typeof view.headRefOid === 'string' && view.headRefOid ? { head: view.headRefOid } : {}) }
}

/**
 * The requests the session's agent opened with `github open` that no folder of the session's has, noted
 * beside its log (`opened.ts`): from a clone it made outside its session (`/tmp/vike-react`), gone
 * by now as often as not (#2664). One of another repository's is kept with the copies' (`copyPrs`),
 * by its repository's name; one of the project's own, opened from a clone of it, with the ones the
 * session opened before (`earlierPrs`). One the session's record names already stays where it is.
 */
async function readNotedRequests({ id, project, workspace, inFolder = false, known }: RequestsOf): Promise<GitHostFacts | undefined> {
  if (workspace === undefined) return known
  // Beside its log, which a session that works in the project's folder keeps in its own.
  const noted = await readOpened(openedNoteIn(project && inFolder ? worktreePath(project.dir, id) : workspace, id))
  if (noted.length === 0) return known
  const before = known ?? {}
  const named = new Set([before.pr?.url, ...(before.earlierPrs ?? []).map(pr => pr.url), ...(before.copyPrs ?? []).map(pr => pr.url)])
  const fresh = noted.filter(pr => !named.has(pr.url))
  if (fresh.length === 0) return known
  const home = project ? await homeUrlFor(project.dir).catch(() => undefined) : undefined
  const own = fresh.filter(pr => isRequestOf(pr.url, home)).map(({ number, url }) => ({ number, url }))
  const others = fresh.filter(pr => !isRequestOf(pr.url, home))
  return {
    ...before,
    ...(own.length > 0 ? { earlierPrs: [...(before.earlierPrs ?? []), ...own] } : {}),
    ...(others.length > 0 ? { copyPrs: keptByCopy(before.copyPrs ?? [], others) } : {}),
  }
}

/** A request of one of the session's copies, as it is read back: the branch it is from where that is known. */
type CopyRequest = PullRequest & { branch?: string }

/**
 * The pull requests of the session's copies of other repositories, read back off each copy, whoever
 * opened them (the agent with `gh`, or a press), and kept on the session's record beside the project's,
 * so its row counts them: the one of the branch each copy is on now, and every one its agent opened
 * since it started from any other branch of the copy (`openedInCopy`): a session that made a second
 * checkout in its copy (`branches create`) and opened a request from it, or switched the copy to a
 * new branch, has both (vikejs/vike#3857 and #3858, #2577). The ones recorded before stay, by their
 * address: a request whose branch is gone is still the session's. Each copy's are together, oldest
 * first (`keptByCopy`). The copies are the ones its session's
 * folder holds: the ones made as it started, and the ones the agent brought in while it went on
 * (`add`, Auto), which the session's facts never name. A branch with no request of its own name may
 * carry one under another (`requestCarried`): a contributor's, checked out with `gh pr checkout`
 * and renamed, that the session's commits were made for, though it could not push them (#2807).
 */
async function readCopyRequests({ id, work, known }: RequestsOf, requestOfBranch: NonNullable<GithubSessionDeps['requestOfBranch']>, openedInCopy: (dir: string) => Promise<CopyRequest[]>): Promise<GitHostFacts | undefined> {
  const git = nodeGitRunner()
  const home = sessionsHome()
  const made = work?.copies?.made ?? []
  const copies = [...made, ...(await foundCopies(home, id, made, git).catch(() => []))]
  if (copies.length === 0) return known
  const folder = work?.copies?.folder ?? sessionFolder(home, id)
  const read = await Promise.all(
    copies.map(async ({ name }) => {
      const dir = join(folder, name)
      const branch = (await git(['branch', '--show-current'], dir).catch(() => '')).trim()
      const [pr, opened] = await Promise.all([branch ? requestOfBranch(dir, branch).catch(() => undefined) : undefined, openedInCopy(dir).catch(() => [])])
      const carried = !pr && branch ? await requestCarried(dir, branch, requestOfBranch, git).catch(() => undefined) : undefined
      const current = pr ? [{ number: pr.number, url: pr.url, branch }] : carried ? [carried] : []
      return [...opened, ...current].map(({ number, url, branch }) => ({ repo: name, number, url, ...(branch !== undefined ? { branch } : {}) }))
    }),
  )
  const copyPrs = keptByCopy(known?.copyPrs ?? [], read.flat())
  return copyPrs.length > 0 ? { ...known, copyPrs } : known
}

/**
 * The request a copy's branch carries under another name, by the name GitHub knows its head by: a
 * branch made with `gh pr checkout` pushes to the contributor's branch at their fork, and keeps
 * doing so when renamed. The request of that name is the branch's when its head is one of the
 * branch's own commits: in the branch, and not in the commit the copy was made at. None for a
 * branch that goes to origin, whose name there is its own, or to none.
 */
async function requestCarried(dir: string, branch: string, requestOfBranch: NonNullable<GithubSessionDeps['requestOfBranch']>, git: GitRunner): Promise<CopyRequest | undefined> {
  const [remote, merge] = await Promise.all(['remote', 'merge'].map(key => git(['config', '--get', `branch.${branch}.${key}`], dir).then(out => out.trim(), () => '')))
  const upstream = merge?.replace(/^refs\/heads\//, '')
  if (!remote || remote === 'origin' || !upstream || upstream === branch) return undefined
  const pr = await requestOfBranch(dir, upstream)
  if (!pr?.head) return undefined
  const within = (tip: string) => git(['merge-base', '--is-ancestor', pr.head!, tip], dir).then(() => true, () => false)
  const start = await copyStart(dir, git)
  if (!(await within(branch)) || (start !== undefined && (await within(start)))) return undefined
  return { number: pr.number, url: pr.url, branch: upstream }
}
