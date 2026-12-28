import { realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { COPY_READY_ENV, copyStart, errorMessage, forkBehindLine, foundCopies, localBranches, nodeGitRunner, sessionFolder, worktreePath } from '@openagt/git-branches'
import { anyOwner, sameLogin, sessionsHome, worksInFolder, type GitRunner, type PullRequest, type RunContext } from '@openagt/hooks'
import { openedByAccount } from './pulls.js'
import { accountLogins, accountsRoot, readFacts, runEnv } from './accounts.js'
import { defaultLogin, loginsFor, teamLogin } from './team.js'
import { nodeGhRunner } from './gh.js'
import { homeUrlFor } from './home.js'
import { keptForksIn, needsWorkflowScope, pushTarget, type PushTarget } from './fork.js'
import { listRequests } from './requests.js'
import { branchesWorked } from './left-branches.js'
import { keptByCopy } from './copy-requests.js'
import { isRequestOf, openedNoteIn, readOpened } from './opened.js'
import { accountNamed, tokenOf } from './working-account.js'

// GitHub's part of a run, which sessions calls: the account the run works as, first of all; where its
// branch goes, for an account that cannot write to the project; and the pull request its branch has,
// read back once the branch is, into the run's facts (`RunFacts.github`), which the run's record
// keeps. What its agent is told is `co-authors.ts`'s and `session-link.ts`'s.

/** One of OpenAgent's GitHub accounts, as a run works as it: its login, and what the run's environment gets for it. */
export interface WorkingAs {
  login: string
  env: Record<string, string>
}

/** Where a run's commits are made, and go as its account: its project's repository, or a session's own folder, with the copies of its repos. */
export type CommitsIn = { project?: string; session: string }

/** What GitHub's part of a run works with; the real one when absent. */
export interface GithubRunDeps {
  /** The newest pull request whose head is `branch` in the project at `dir`, open or closed, with its head commit; none when there is none, or GitHub cannot say. */
  requestOfBranch?: (dir: string, branch: string) => Promise<(PullRequest & { head?: string }) | undefined>
  /** The pull request `number` of the project at `dir`, with its head commit; none when GitHub cannot say. */
  requestNumbered?: (dir: string, number: number) => Promise<(PullRequest & { head?: string }) | undefined>
  /** The pull requests of the project at `dir` opened at or after `since` from any of `branches`, by `author` when one is given, oldest first, each with its branch; none where GitHub cannot say. */
  requestsOpened?: (dir: string, query: { branches: readonly string[]; since: string; author?: string }) => Promise<(PullRequest & { branch?: string })[]>
  /** The branches the run `runId` worked on since a time, its checkout at `dir` (`left-branches.ts`). */
  branchesWorked?: (dir: string, since: string, runId: string) => Promise<string[]>
  /** Whether the repository at `dir` is on GitHub. */
  onGithub?: (dir: string) => Promise<boolean>
  /** OpenAgent's account `user`, else the one runs use, as a run in the repository at `dir` works as it, its commits made in `commitsIn`; throws when OpenAgent has no such account. */
  workAs?: (dir: string, user: string | undefined, commitsIn: CommitsIn) => Promise<WorkingAs>
  /** Where the checkout at `cwd` pushes as the account in `env`, its fork made ready where the account cannot write to the project (`fork.ts`). */
  pushTarget?: (cwd: string, env: Record<string, string>) => Promise<PushTarget>
}

/** Whether the repository at `dir` is on GitHub. */
export const isOnGithub = async (dir: string): Promise<boolean> => (await homeUrlFor(dir).catch(() => undefined)) !== undefined

/** Where the checkout at `cwd` pushes as the account in `env`. The account's fork is kept in its folder from one session to the next (`KeptForks`): the person's own login has none. */
export const pushTargetAs = (cwd: string, env: Record<string, string>): Promise<PushTarget> => pushTarget(cwd, { env, git: nodeGitRunner(env), point: true, ...(env['GH_CONFIG_DIR'] ? { kept: keptForksIn(env['GH_CONFIG_DIR']) } : {}) })

/** OpenAgent's account `user`, else the one runs use, with the token GitHub said is its own, and its name on the commits made in `commitsIn`. */
async function openagentAccount(dir: string, user: string | undefined, commitsIn: CommitsIn): Promise<WorkingAs> {
  const gh = nodeGhRunner()
  const { login, dir: home } = await accountNamed(user, dir, gh, process.env)
  return { login, env: runEnv(await tokenOf(login, home, dir, gh), home, readFacts(home), process.env, await gitDirsOf(commitsIn)) }
}

/**
 * The git directories of `commitsIn`, as git's `gitdir:` matches them, by their real path: a
 * project's own (its common directory, its main checkout's) and its worktrees' (in it), the run's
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

/**
 * A run told to publish (its Auto level is a branch, a pull request or a merge) whose account cannot write to the project
 * pushes to the account's fork, made ready now: the session of vikejs/vike as brillout-agent pushed to the project, was
 * refused, and ended with no pull request. Its checkout pushes there from here on, and its pull request goes from there.
 * Where that could not be settled (GitHub not reached, a fork that cannot be made ready), the run is told what failed; its
 * push then says why. So do its copies of repos on GitHub, the ones made as it starts, and the ones its agent brings in
 * later (`branches add`, made ready with `github fork` as they are copied in): a session started with "Any projects" that
 * copied vike in pushed to vikejs/vike, and was refused.
 */
export async function pushToFork(ctx: RunContext, { onGithub = isOnGithub, pushTarget: forkFor = pushTargetAs }: GithubRunDeps = {}): Promise<void> {
  const publish = ctx.options.publish
  if (publish !== 'branch' && publish !== 'pr' && publish !== 'merge') return
  // A project its agent brings in later (`branches add`) is made ready the same way, as it is copied in, before the agent works in it.
  ctx.env[COPY_READY_ENV] = JSON.stringify([[process.execPath, GITHUB_BIN, 'fork']])
  if (ctx.project && ctx.workspace && (await onGithub(ctx.project.dir))) tellWhereTo(ctx, await forkFor(ctx.workspace, { ...ctx.env }))
  // Its copies of repos are checkouts of its own as well: a session started with "Any projects" works in them alone.
  const copies = ctx.facts['git-branches']?.copies
  for (const copy of copies?.made ?? []) {
    const dir = join(copies!.folder, copy.name)
    if (await onGithub(dir)) tellWhereTo(ctx, await forkFor(dir, { ...ctx.env }), copy.name)
  }
}

/** The agent is told, with its prompt, where its branch goes, or why it cannot go to a fork: of the project's checkout, or of its copy `copy`. */
function tellWhereTo(ctx: RunContext, target: PushTarget, copy?: string): void {
  const its = copy !== undefined ? `${copy}, your copy of a repo` : 'this project'
  if (!target.ok) ctx.context.push({ text: `Where your pushes ${copy !== undefined ? `from ${copy} ` : ''}go could not be settled: ${target.error}.` })
  else if (target.fork !== undefined) {
    ctx.context.push({ text: `Your GitHub account cannot write to ${its}: your pushes ${copy !== undefined ? 'from it ' : ''}go to its fork ${target.fork}, and your pull request goes from there into the ${copy !== undefined ? 'repository' : 'project'}.` })
    // A fork left behind: said with why, its push refused until it is brought up.
    if (target.behind !== undefined) ctx.context.push({ text: needsWorkflowScope(target.behind) ? `Your push to it will be refused: ${forkBehindLine(target.fork, ctx.env['GH_CONFIG_DIR'])}.` : `The fork could not be brought up to the ${copy !== undefined ? 'repository' : 'project'}: ${target.behind}.` })
  }
}

/** This package's command, beside `dist/`: what a copy brought in later is made ready with. */
const GITHUB_BIN = fileURLToPath(new URL('../bin/github', import.meta.url))

/**
 * The run works as one of OpenAgent's GitHub accounts, never the person's own login: the one
 * picked for it (`options.github.account`, that of a profile picked for it among them), else the
 * one the Default profile names, else the account runs use. What its
 * environment gets for it is the run's from here on, its agent's and its own git's, and its login
 * goes on its record. The repository that decides is the project's: a project on no GitHub
 * repository works as no account of this module's, and one picked an account there is refused. A
 * session with no project works as its account whatever its repos, and with none: its folder is on
 * no host, and it may reach GitHub all the same (a clone, a new repository, the person's pull
 * requests). With no account picked and none OpenAgent has, such a session goes on as no account:
 * it may need none. An account picked for the run that cannot be worked as is refused, rather than
 * run as someone else; the Default profile's that this computer no longer has gives way to the
 * account runs use.
 */
export async function workAsAccount(ctx: RunContext, { onGithub = isOnGithub, workAs = openagentAccount }: GithubRunDeps = {}): Promise<void> {
  const picked = ctx.options.github?.account
  if (ctx.project && !(await onGithub(ctx.project.dir))) {
    if (picked !== undefined) throw new Error(`This session works as @${picked} on GitHub, and it works in no repository on GitHub.`)
    return
  }
  // A session's own folder is made after its account is picked: gh is asked in the person's home folder.
  const dir = ctx.project?.dir ?? homedir()
  const commitsIn: CommitsIn = { ...(ctx.project ? { project: ctx.project.dir } : {}), session: ctx.id }
  const kept = picked === undefined ? await defaultLogin(ctx.settings) : undefined
  // On a machine shared by a team, the run works as an account of its person's, or a shared one (team.ts): never someone else's,
  // but the account a call on GitHub named, which may be another teammate's (`calledAs` chose it). A guest's run goes on as
  // the machine's own does.
  const caller = ctx.options.caller
  if (caller && !caller.guest) {
    const all = accountLogins(accountsRoot(process.env))
    if (picked !== undefined && ctx.options.github?.calledOn !== undefined) {
      const called = all.find(login => sameLogin(login, picked))
      if (called === undefined) throw new Error(`This session works as @${picked} on GitHub, the account its call named, and this computer no longer has it.`)
      const working = await workAs(dir, called, commitsIn)
      Object.assign(ctx.env, working.env)
      ctx.facts.github = { ...ctx.facts.github, account: working.login }
      return
    }
    const keptOk = kept !== undefined && loginsFor(caller, all).includes(kept) ? kept : undefined
    const login = teamLogin(caller, picked ?? keptOk, all)
    if (login === undefined) {
      if (!ctx.project) return
      throw new Error(`You have no GitHub account on this computer: add yours in Settings › Accounts, or ask ${anyOwner(caller.owners)} to share one.`)
    }
    const working = await workAs(dir, login, commitsIn)
    // Its commits are the account's, as with no team: the person who asked did not write them.
    Object.assign(ctx.env, working.env)
    ctx.facts.github = { ...ctx.facts.github, account: working.login }
    return
  }
  let working: WorkingAs
  try {
    working = await workAs(dir, picked ?? kept, commitsIn).catch(err => (kept !== undefined ? workAs(dir, undefined, commitsIn) : Promise.reject(err)))
  } catch (err) {
    // One that works in the project's folder publishes nothing, so it needs no account: it goes on as the person's own git does.
    if ((!ctx.project || worksInFolder(ctx.options)) && picked === undefined) return
    throw new Error(picked !== undefined ? `This session works as @${picked} on GitHub, and it cannot be used here: ${errorMessage(err)}` : errorMessage(err))
  }
  Object.assign(ctx.env, working.env)
  ctx.facts.github = { ...ctx.facts.github, account: working.login }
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

/**
 * The pull request the agent opened, if any, read back off the branch the run's work is on; a
 * run with no branch has none. The run's request and the ones it opened before: a request other
 * than the run's puts that one among the earlier ones, each once, and never the run's own, so work
 * moved back to a branch takes its request back. The requests it opened on branches it left on the
 * way (`leftOn`: a session sent one task after another, each on a branch of its own, all in one
 * run) are earlier ones too, oldest first. The earlier ones are said whenever the run has had any,
 * so a list emptied by the work moving back is said too. Then the ones it opened from anywhere
 * else, which it noted as it opened them ({@link readNotedRequests}). `since` is when the agent
 * started in this process, none when it never did: the requests it opened are the ones opened since.
 */
export async function readRequest(ctx: RunContext, since: string | undefined, deps: GithubRunDeps = {}): Promise<void> {
  const { requestOfBranch = branchRequest, requestNumbered = numberedRequest, requestsOpened = requestsOpenedOn, branchesWorked: leftOf = branchesWorked } = deps
  const author = ctx.facts.github?.account
  const opened = (dir: string, branches: readonly string[]): Promise<CopyRequest[]> =>
    since === undefined || branches.length === 0 ? Promise.resolve([]) : requestsOpened(dir, { branches, since, ...(author !== undefined ? { author } : {}) }).catch(() => [])
  /** The requests the run's agent opened on the other branches it worked on since it started: a session sent one task after another opens one on each. */
  const leftOn = async (dir: string, branch: string): Promise<PullRequest[]> => {
    if (since === undefined || ctx.workspace === undefined) return []
    const branches = await leftOf(ctx.workspace, since, ctx.id).catch(() => [])
    return (await opened(dir, branches.filter(name => name !== branch))).map(({ number, url }) => ({ number, url }))
  }
  /** The requests the run's agent opened since it started from any branch of its copy at `dir`: a copy is the session's alone, and a second branch made in it (`branches create`) is the agent's (#2577). */
  const openedInCopy = async (dir: string): Promise<CopyRequest[]> => (since === undefined ? [] : opened(dir, await localBranches(dir)))
  await readCopyRequests(ctx, requestOfBranch, openedInCopy)
  await readProjectRequest(ctx, requestOfBranch, requestNumbered, leftOn)
  await readNotedRequests(ctx)
}

/**
 * The project's request of the run's branch, and the ones it opened before: see {@link readRequest}. A branch with no
 * request of its own name, on a run whose record names none yet, has the request the run was called on when its work is
 * on it ({@link requestCalledOn}).
 */
async function readProjectRequest(ctx: RunContext, requestOfBranch: NonNullable<GithubRunDeps['requestOfBranch']>, requestNumbered: NonNullable<GithubRunDeps['requestNumbered']>, leftOn: (dir: string, branch: string) => Promise<PullRequest[]>): Promise<void> {
  const branch = ctx.facts['git-branches']?.branch
  if (branch === undefined || !ctx.project) return
  const before = ctx.facts.github ?? {}
  const [pr, left] = await Promise.all([requestOfBranch(ctx.project.dir, branch).catch(() => undefined), leftOn(ctx.project.dir, branch)])
  let named = before.pr
  let earlier = before.earlierPrs ?? []
  if (pr && named && pr.url !== named.url) earlier = [...earlier, { number: named.number, url: named.url }]
  if (pr) named = pr
  if (!named) named = await requestCalledOn(ctx, ctx.project.dir, branch, requestNumbered)
  earlier = [...earlier, ...left]
  earlier = earlier.filter((one, at) => one.url !== named?.url && earlier.findIndex(other => other.url === one.url) === at)
  ctx.facts.github = {
    ...(before.account !== undefined ? { account: before.account } : {}),
    ...(named ? { pr: named } : {}),
    ...(before.earlierPrs !== undefined || earlier.length > 0 ? { earlierPrs: earlier } : {}),
    ...(before.copyPrs !== undefined ? { copyPrs: before.copyPrs } : {}),
  }
}

/**
 * The pull request the run was called on, when the run's work is on it: a contributor's, from a fork that lets the
 * project's maintainers push to it, which the run pushed to by its address (`editableForkLine` in github-auto-reply).
 * Its branch has no request of its own name, and git keeps no ref of a push to an address, so its commits read as never
 * pushed, a week after the request merged (#2982). The request is the run's when its head holds the branch's last
 * commit, and that commit is not in the one the branch was made at: commits the run made on top and could not push still
 * wait on the person, and a branch with no commit past where it was made holds none of the run's work, though the request
 * may hold that commit.
 */
async function requestCalledOn(ctx: RunContext, dir: string, branch: string, requestNumbered: NonNullable<GithubRunDeps['requestNumbered']>, git: GitRunner = nodeGitRunner()): Promise<PullRequest | undefined> {
  const called = ctx.options.github?.calledOn
  if (called === undefined || !isRequestOf(called, await homeUrlFor(dir).catch(() => undefined))) return undefined
  const number = Number(/\/pull\/(\d+)/.exec(called)?.[1])
  const pr = Number.isSafeInteger(number) ? await requestNumbered(dir, number).catch(() => undefined) : undefined
  if (!pr?.head) return undefined
  const holds = (later: string) => git(['merge-base', '--is-ancestor', branch, later], dir).then(() => true, () => false)
  const start = ctx.facts['git-branches']?.baseCommit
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
 * The requests the run's agent opened with `github open` that no folder of the run's has, noted
 * beside its log (`opened.ts`): from a clone it made outside its session (`/tmp/vike-react`), gone
 * by now as often as not (#2664). One of another repository's is kept with the copies' (`copyPrs`),
 * by its repository's name; one of the project's own, opened from a clone of it, with the ones the
 * run opened before (`earlierPrs`). One the run's record names already stays where it is.
 */
async function readNotedRequests(ctx: RunContext): Promise<void> {
  if (ctx.workspace === undefined) return
  // Beside its log, which a run that works in the project's folder keeps in its own.
  const noted = await readOpened(openedNoteIn(ctx.project && worksInFolder(ctx.options) ? worktreePath(ctx.project.dir, ctx.id) : ctx.workspace, ctx.id))
  if (noted.length === 0) return
  const before = ctx.facts.github ?? {}
  const named = new Set([before.pr?.url, ...(before.earlierPrs ?? []).map(pr => pr.url), ...(before.copyPrs ?? []).map(pr => pr.url)])
  const fresh = noted.filter(pr => !named.has(pr.url))
  if (fresh.length === 0) return
  const home = ctx.project ? await homeUrlFor(ctx.project.dir).catch(() => undefined) : undefined
  const own = fresh.filter(pr => isRequestOf(pr.url, home)).map(({ number, url }) => ({ number, url }))
  const others = fresh.filter(pr => !isRequestOf(pr.url, home))
  ctx.facts.github = {
    ...before,
    ...(own.length > 0 ? { earlierPrs: [...(before.earlierPrs ?? []), ...own] } : {}),
    ...(others.length > 0 ? { copyPrs: keptByCopy(before.copyPrs ?? [], others) } : {}),
  }
}

/** A request of one of the run's copies, as it is read back: the branch it is from where that is known. */
type CopyRequest = PullRequest & { branch?: string }

/**
 * The pull requests of the run's copies of other repositories, read back off each copy, whoever
 * opened them (the agent with `gh`, or a press), and kept on the run's record beside the project's,
 * so its row counts them: the one of the branch each copy is on now, and every one its agent opened
 * since it started from any other branch of the copy (`openedInCopy`): a session that made a second
 * checkout in its copy (`branches create`) and opened a request from it, or switched the copy to a
 * new branch, has both (vikejs/vike#3857 and #3858, #2577). The ones recorded before stay, by their
 * address: a request whose branch is gone is still the session's. Each copy's are together, oldest
 * first (`keptByCopy`). The copies are the ones its session's
 * folder holds: the ones made as it started, and the ones the agent brought in while it went on
 * (`add`, Auto), which the run's facts never name. A branch with no request of its own name may
 * carry one under another (`requestCarried`): a contributor's, checked out with `gh pr checkout`
 * and renamed, that the session's commits were made for, though it could not push them (#2807).
 */
async function readCopyRequests(ctx: RunContext, requestOfBranch: NonNullable<GithubRunDeps['requestOfBranch']>, openedInCopy: (dir: string) => Promise<CopyRequest[]>): Promise<void> {
  const git = nodeGitRunner()
  const home = sessionsHome()
  const made = ctx.facts['git-branches']?.copies?.made ?? []
  const copies = [...made, ...(await foundCopies(home, ctx.id, made, git).catch(() => []))]
  if (copies.length === 0) return
  const folder = ctx.facts['git-branches']?.copies?.folder ?? sessionFolder(home, ctx.id)
  const before = ctx.facts.github?.copyPrs ?? []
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
  const copyPrs = keptByCopy(before, read.flat())
  if (copyPrs.length > 0) ctx.facts.github = { ...(ctx.facts.github ?? {}), copyPrs }
}

/**
 * The request a copy's branch carries under another name, by the name GitHub knows its head by: a
 * branch made with `gh pr checkout` pushes to the contributor's branch at their fork, and keeps
 * doing so when renamed. The request of that name is the branch's when its head is one of the
 * branch's own commits: in the branch, and not in the commit the copy was made at. None for a
 * branch that goes to origin, whose name there is its own, or to none.
 */
async function requestCarried(dir: string, branch: string, requestOfBranch: NonNullable<GithubRunDeps['requestOfBranch']>, git: GitRunner): Promise<CopyRequest | undefined> {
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
