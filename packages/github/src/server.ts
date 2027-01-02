import { join } from 'node:path'
import { worksInFolder, sessionFolder, copyPath } from '@openagt/sessions/folder'
import { gitAccountsOf } from '@openagt/git/plugin'
import { act, read, type RpcHost } from '@openagt/ui/rpc'
import { START_FROM, followMerge, localBranches, originGit, sessionCopies, workAt } from '@openagt/git-branches'
import { nodeGitRunner, originDefaultBranch, currentBranch } from '@openagt/git'
import { homeUrlFor } from './home.js'
import { pushAsAccount } from './publish.js'
import { cachedChecks, checksRead, requestAt, cachedPrStates, cachedPrsForBranch, cachedRepositoryStates, holdRequest, pickSessionPr, readNamed, repositoryGitHost, requestsReadOn, type LinkedPr } from './pulls.js'
import { isRequestOf, openedNoteIn, readOpened, repositoryOf } from './opened.js'
import { branchesWorked } from './left-branches.js'
import { keptByCopy } from './copy-requests.js'
import { keepOwner } from './session-requests.js'
import { HOST, picksPath } from './accounts.js'
import { accountsFor, addingFor, mayForget, othersFor, shareAs } from './team.js'
import { accountsChanged, cliAnswer, githubAccounts } from './host-accounts.js'
import { fixText } from './checks.js'
import type { GithubAccount, GithubAccounts } from './cli.js'
import type { CopyPullRequest, PullRequest, PullRequestState } from '@openagt/sessions'
import { projectSessions, isSessionId, type SessionSummary } from '@openagt/sessions'
import { sessionsHome } from '@openagt/local-data'
import { earlierPrHandoff, forgetRequests, prHandoffOf, readEarlierPr, readSessionPr, requestText, type EarlierPrRead, type PrHandoff } from './handoff.js'
import { addOwner, readHosted, readOwners, removeOwner, type HostedRead } from './hosted.js'
import { isWatched } from './merge-watch.js'
import { isAccessRefusal, mergerOf, noMergerWords } from './merger.js'

// github's server part (`@openagt/ui/rpc`): what its places in the dashboard read and do.
// OpenAgent's own GitHub accounts, for the Accounts page and every place that picks one: read,
// forgotten, added by a login in the browser, and gh installed for them. A press
// runs this package's own command in this process, never one a page sent. The accounts are this
// computer's and no project's: the dashboard calls these in no project of its own.

export type { Carries, PrHandoff } from './handoff.js'

/** What a press answered: done, with what it did in a few words, or why not, in words for the person. */
export type Pressed = { ok: true; said?: string } | { ok: false; error: string }

/** A press's answer, and once it did what it did, its words in the session's log, by whoever pressed it: "Branch pushed by Rom". */
async function noted<P extends Pressed>(host: RpcHost, sessionId: string, act: string, pressed: P): Promise<P> {
  if (pressed.ok) await projectSessions(host).note(sessionId, act)
  return pressed
}

/** OpenAgent's GitHub accounts, and the projects on GitHub, by name: what uses them. */
export interface AccountsRead extends GithubAccounts {
  projects: string[]
  /** For an owner of a team, where there are some: the accounts only other people's sessions use, which no session of theirs does. An answer a browser kept from an older version has none. */
  others?: GithubAccount[]
}

/** OpenAgent's GitHub accounts and what is missing for them: the last answer, the accounts read again behind it. */
export const accounts = read(async (host: RpcHost): Promise<AccountsRead> => {
  const [read, projects] = await Promise.all([githubAccounts(), host.projects().catch(() => [])])
  // On a computer shared by a team, the caller's and the shared ones (team.ts).
  const others = othersFor(read, host.caller)
  return { ...accountsFor(read, host.caller), ...(others.length > 0 ? { others } : {}), projects: projects.filter(project => project.remote?.split('/')[0] === HOST).map(project => project.name) }
})

/** A press of the accounts' own commands: what is read of them after it is read after it. */
async function press(args: string[]): Promise<Pressed> {
  const done = await cliAnswer(args)
  accountsChanged()
  return done.ok ? { ok: true } : done
}

/** On a computer shared by a team: whose an account is the caller's to share, or not. */
export const share = act(async (host: RpcHost, { login, on }: { login: string; on: boolean }): Promise<Pressed> => {
  if (!host.caller) return { ok: false, error: 'Sharing is for a computer shared by a team.' }
  return teamPress(() => shareAs(host.caller!, String(login), on === true, picksPath()))
})

/** A change of the team's word on the accounts: what is read of them after it is read after it. */
function teamPress(change: () => void): Pressed {
  try {
    change()
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
  accountsChanged()
  return { ok: true }
}

/**
 * Remove an account, on this computer: gh forgets it, and its token goes on working wherever
 * else it is.
 */
export const forget = act(async (host: RpcHost, { login }: { login: string }): Promise<Pressed> => {
  if (!mayForget(host.caller, String(login))) return { ok: false, error: `@${login} is someone else’s: only they or an owner of the team can remove it.` }
  return press(['forget', String(login)])
})

/** Log another account in, in the browser: the code the person types, and where. */
export const login = act(async (host: RpcHost): Promise<{ ok: true; code: string; url: string } | { ok: false; error: string }> => {
  // On a computer shared by a team, the account this login adds is the caller's.
  addingFor(host.caller)
  const done = await cliAnswer(['login'])
  accountsChanged()
  if (!done.ok) return done
  const said = done.output as { code?: unknown; url?: unknown } | null
  return typeof said?.code === 'string' && typeof said.url === 'string' && said.url.startsWith('https://') ? { ok: true, code: said.code, url: said.url } : { ok: false, error: 'gh gave no code to sign in with.' }
})

/** Give up the login under way: gh stops waiting, and the press to add an account is back. */
export const stopLogin = act(async (): Promise<Pressed> => press(['stop-login']))

/** Install gh, with no admin; the page follows the install. */
export const install = act(async (): Promise<Pressed> => press(['install']))

/** The repositories OpenAgent's accounts and the owners the person named have on GitHub: what the project picker offers to add (`project.repos`). */
export const repos = read(async (host: RpcHost): Promise<HostedRead> => readHosted(host.caller))

/** The users and organizations on GitHub whose repositories the picker lists, by name. */
export const owners = read(async (host: RpcHost): Promise<string[]> => readOwners(host.caller))

/** List one more user's or organization's repositories, as a person types it. */
export const addRepoOwner = act(async (host: RpcHost, { owner }: { owner: string }): Promise<Pressed> => addOwner(owner, host.caller))

/** Stop listing an owner's repositories. */
export const removeRepoOwner = act(async (host: RpcHost, { owner }: { owner: string }): Promise<Pressed> => removeOwner(owner, host.caller))

/** Whether the project the call is in is on GitHub; a session with no project may reach GitHub all the same. */
export const where = read(async (host: RpcHost): Promise<{ project: boolean; github: boolean }> => {
  const project = await host.project()
  return { project: project !== undefined, github: project === undefined || project.remote?.split('/')[0] === HOST }
})

/** One session of the project, as its host lists it; none for an id that names no session. */
async function sessionOf(host: RpcHost, sessionId: string): Promise<SessionSummary | undefined> {
  return (await projectSessions(host).sessions({ ids: [sessionId] }))[0]
}

/** The ended session a press acts on, as its host lists it; why the press is refused otherwise: no session by that id, or one still writing its branch. */
async function endedSession(host: RpcHost, sessionId: unknown): Promise<{ session: SessionSummary | undefined } | { refused: Pressed }> {
  if (!isSessionId(sessionId)) return { refused: { ok: false, error: 'Unknown session.' } }
  const session = await sessionOf(host, sessionId)
  return session?.status === 'working' ? { refused: { ok: false, error: 'This session is still working: stop it first.' } } : { session }
}

/** Whether the page named one of a session's requests: a number GitHub could have given one. */
function isPrNumber(number: unknown): number is number {
  return typeof number === 'number' && Number.isInteger(number) && number > 0
}

/**
 * What the bar under an ended session offers for its pull request, or a copy's (`repo`, by its name in
 * the session's folder), or one of the requests of the project it opened before its last (`pr`, by
 * its number), or one of a copy's other than its branch's (`repo` and `pr`), which has a row of its own.
 */
export const pullRequest = read(async (host: RpcHost, { sessionId, repo, pr }: { sessionId: string; repo?: string; pr?: number }): Promise<PrHandoff> => {
  if (!isSessionId(sessionId) || (pr !== undefined && !isPrNumber(pr))) return {}
  const session = await sessionOf(host, sessionId)
  if (session?.status === 'working') return {}
  const read = pr === undefined ? await readSessionPr(host.root, sessionId, session, repo).catch(() => undefined) : undefined
  const earlier = pr !== undefined ? await earlierPr(host, sessionId, session, repo, pr).catch(() => undefined) : undefined
  const offered = pr === undefined ? await prHandoffOf(read) : earlierPrHandoff(earlier)
  // Left to this package's own watcher, which GitHub does not report as armed: it merges once the checks pass, while it still waits.
  if (offered.merge && offered.pr && isWatched(read?.at.cwd ?? earlier?.cwd ?? host.root, offered.pr.number)) return { pr: offered.pr, armed: true }
  if (!offered.merge || !offered.pr) return offered
  // What it needs fixed first, when nothing hands it to the agent yet: the bar's first press asks it.
  const fix = await fixOf(host, sessionId, session, offered.pr.url)
  const withFix = fix !== undefined ? { ...offered, fix } : offered
  // A request that conflicts with the branch it goes into cannot merge: its press says why, greyed.
  const conflictsWith = checksRead(offered.pr.url)?.conflictsWith
  if (conflictsWith !== undefined) return { ...withFix, conflictsWith }
  // Who merges: named beside the press, or none here, and the press sends the person to GitHub.
  const merger = await mergerOf(read?.at.cwd ?? earlier?.cwd ?? host.root, offered.pr.base, host.caller).catch(() => undefined)
  if (merger === undefined) return withFix
  return 'login' in merger ? { ...withFix, mergeAs: merger.login } : { ...withFix, mergeOnGithub: noMergerWords(merger, offered.pr.number) }
})

/**
 * What the session's open request at `url` needs fixed, as its checks were last read: its conflict and
 * how many checks failed. None when it needs nothing, or when the agent has it already: a press
 * here asked it (the checks' hover says so, as this does).
 */
async function fixOf(host: RpcHost, sessionId: string, session: SessionSummary | undefined, url: string): Promise<PrHandoff['fix']> {
  const read = checksRead(url)
  const failed = (read?.checks ?? []).filter(check => check.state === 'failed').length
  const conflictsWith = read?.conflictsWith
  if (failed === 0 && conflictsWith === undefined) return undefined
  if (fixAskedOf(sessionId, session) === url) return undefined
  return { failed, ...(conflictsWith !== undefined ? { conflictsWith } : {}) }
}

/** One of the session's requests other than the one its work is on now, by its number: the project's (its earlier ones), or its copy `repo`'s. */
async function earlierPr(host: RpcHost, sessionId: string, session: SessionSummary | undefined, repo: string | undefined, pr: number): Promise<EarlierPrRead | undefined> {
  if (repo === undefined) return readEarlierPr(host.root, session, pr)
  const copy = await workAt(host.root, sessionId, session, repo)
  return copy && readEarlierPr(host.root, session, pr, undefined, { repo, cwd: copy.cwd })
}

/** The request a merge or a close acts on: where it is, the branch it is from, and the request as GitHub says it now. */
interface PressedPr {
  cwd: string
  branch?: string | undefined
  pr?: LinkedPr | undefined
}

/** The session's request, a copy's (`repo`), or one of its earlier ones (`pr`): what a merge or a close acts on; none where the session has none of these. */
async function pressedPr(host: RpcHost, sessionId: string, session: SessionSummary | undefined, repo: string | undefined, pr: unknown): Promise<PressedPr | undefined> {
  if (pr !== undefined) {
    if (!isPrNumber(pr)) return undefined
    const earlier = await earlierPr(host, sessionId, session, repo, pr)
    return earlier && { cwd: earlier.cwd, branch: earlier.branch, pr: earlier.pr }
  }
  const read = await readSessionPr(host.root, sessionId, session, repo)
  return read && { cwd: read.at.cwd, branch: read.at.branch, pr: read.pr }
}

/**
 * Open a pull request for the session's branch, or a copy's: the branch pushed as an account of
 * OpenAgent's, then the request opened, into the branch the session's options name (`github.prBase`)
 * or the repository's default. Its title and body say what its commits did. A session's request is
 * written on its record, which every place then reads it from.
 */
export const openPr = act(async (host: RpcHost, { sessionId, repo, draft }: { sessionId: string; repo?: string; draft?: boolean }): Promise<Pressed & { number?: number }> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const read = await readSessionPr(host.root, sessionId, ended.session, repo, { fresh: true }).catch(() => null)
  if (read === null) return { ok: false, error: 'Could not check on GitHub whether this branch already has a pull request. Try again.' }
  const offered = await prHandoffOf(read, async () => undefined)
  if (!read || !offered.open || read.at.branch === undefined) return { ok: false, error: offered.pr ? `This session already has PR #${offered.pr.number}.` : 'This session has no work to open a pull request for.' }
  const { cwd, branch } = { cwd: read.at.cwd, branch: read.at.branch }
  const git = await originGit(cwd, gitAccountsOf(host.plugins).git)
  if (!git) return { ok: false, error: 'OpenAgent could not use any account to push this branch. Add one in Settings › Accounts or, if there is one, check your connection and try again.' }
  // An account that cannot write to the project pushes to its fork, made ready now (publish.ts).
  const pushed = await pushAsAccount(cwd, branch, git)
  if (!pushed.ok) return { ok: false, error: `Could not push the branch: ${pushed.error}` }
  const fork = pushed.fork
  const text = await requestText(cwd, sessionId, read.handoff, { title: ended.session?.title })
  const base = repo === undefined ? ended.session?.options?.github?.prBase : undefined
  // Signed as the agent signs a request it opens itself: its logo, model and effort, as the session's last turn ran, and a link to the session,
  // in its project's pages, however the folder of a copy it opens from is named (#2657).
  const project = await host.project()
  const writer = { ...ended.session?.options?.['agent-driver'], session: sessionId, ...(project !== undefined ? { project: project.dir } : {}) }
  const opened = await cliAnswer(['open', `--branch=${branch}`, ...(fork !== undefined ? [`--fork=${fork}`] : []), `--title=${text.title}`, `--body=${text.body}`, ...(base !== undefined ? [`--base=${base}`] : []), ...(draft ? ['--draft'] : [])], cwd, { writer })
  forgetRequests(cwd, branch)
  if (!opened.ok) return { ok: false, error: `Could not open the pull request: ${opened.error}` }
  const request = (opened.output as { request?: { number?: unknown; url?: unknown } }).request
  if (typeof request?.number !== 'number' || typeof request.url !== 'string') return { ok: false, error: 'The pull request may be open, but GitHub did not say its number. Look on GitHub before you try again.' }
  // GitHub's list of the branch's requests may not have it for a few seconds: known here at once.
  const head = read.handoff.commits[0]?.sha
  holdRequest(cwd, branch, { number: request.number, url: request.url, state: 'OPEN', title: text.title, createdAt: new Date().toISOString(), ...(head !== undefined ? { headRefOid: head } : {}), ...(base !== undefined ? { base } : {}) })
  // The session's request is on its record; a copy's is kept beside it, after the copy's others (#2577).
  if (repo === undefined) await projectSessions(host).record(sessionId, { github: { pr: { number: request.number, url: request.url } } })
  else await projectSessions(host).record(sessionId, { github: { copyPrs: keptByCopy(ended.session?.copyPrs ?? [], [{ repo, number: request.number, url: request.url, branch }]) } }).catch(() => {})
  return noted(host, sessionId, `${draft ? 'Draft pull request' : 'Pull request'} #${request.number} opened`, { ok: true, said: `Opened ${draft ? 'draft ' : ''}PR #${request.number}.`, number: request.number })
})

/** Push the commits the session's open request does not have yet: the branch, as an account of OpenAgent's, where Open PR pushed it. */
export const updatePr = act(async (host: RpcHost, { sessionId, repo }: { sessionId: string; repo?: string }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const read = await readSessionPr(host.root, sessionId, ended.session, repo)
  if (!read || read.at.branch === undefined) return { ok: false, error: 'This session has no branch to push.' }
  const git = await originGit(read.at.cwd, gitAccountsOf(host.plugins).git)
  if (!git) return { ok: false, error: 'OpenAgent could not use any account to push this branch. Add one in Settings › Accounts or, if there is one, check your connection and try again.' }
  // Where Open PR pushed: the account's fork where it cannot write to the project.
  const pushed = await pushAsAccount(read.at.cwd, read.at.branch, git)
  forgetRequests(read.at.cwd, read.at.branch)
  return noted(host, sessionId, 'Pull request updated', pushed.ok ? { ok: true, said: 'Pushed.' } : { ok: false, error: `Could not push the branch: ${pushed.error}` })
})

/**
 * Merge the session's open request: merged at once where its checks have passed, else armed on GitHub
 * to merge once they do, or watched by this package where the repository allows no auto-merge; a
 * draft is marked ready on the way. "Already merged" is an answer, not an action.
 */
export const mergePr = act(async (host: RpcHost, { sessionId, repo, pr: number }: { sessionId: string; repo?: string; pr?: number }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const read = await pressedPr(host, sessionId, ended.session, repo, number)
  const pr = read?.pr
  if (!read || !pr) return { ok: false, error: 'This session has no pull request to merge.' }
  if (pr.state !== 'OPEN') return { ok: false, error: `PR #${pr.number} is already ${pr.state.toLowerCase()}.` }
  // As the account here that may merge; none may, and GitHub would only refuse it: said in plain words.
  const merger = await mergerOf(read.cwd, pr.base, host.caller).catch(() => undefined)
  if (merger !== undefined && 'none' in merger) return { ok: false, error: noMergerWords(merger, pr.number).why }
  const merged = await cliAnswer(['merge', String(pr.number), ...(merger !== undefined ? [`--user=${merger.login}`] : [])], read.cwd)
  forgetRequests(read.cwd, read.branch)
  if (!merged.ok) {
    const as = merger !== undefined ? `@${merger.login}` : 'OpenAgent’s GitHub account'
    if (isAccessRefusal(merged.error)) return { ok: false, error: `GitHub did not let ${as} merge PR #${pr.number}: it needs write access to the project. Merge it on GitHub with an account that can.` }
    return { ok: false, error: `Could not merge the pull request: ${merged.error}` }
  }
  const outcome = (merged.output as { outcome?: unknown }).outcome
  if (outcome === 'merged' && read.branch !== undefined) holdRequest(read.cwd, read.branch, { ...pr, state: 'MERGED' })
  // Merged into the project's main branch: its folder comes up to it with the merge, where it can.
  if (outcome === 'merged' && repo === undefined) await followMerge(host.root, { origin: await originGit(host.root, gitAccountsOf(host.plugins).git) }).catch(() => false)
  return noted(host, sessionId, outcome === 'merged' ? `Pull request #${pr.number} merged` : `Pull request #${pr.number} set to merge when its checks pass`, { ok: true, said: outcome === 'merged' ? `Merged PR #${pr.number}.` : `PR #${pr.number} merges when its checks pass.` })
})

/**
 * Close the session's open pull request without merging it, or a copy's: its branch stays, and it can
 * be reopened on GitHub. The bar asks the person first.
 */
export const closePr = act(async (host: RpcHost, { sessionId, repo, pr: number }: { sessionId: string; repo?: string; pr?: number }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const read = await pressedPr(host, sessionId, ended.session, repo, number)
  const pr = read?.pr
  if (!read || !pr) return { ok: false, error: 'This session has no pull request to close.' }
  if (pr.state !== 'OPEN') return { ok: false, error: `PR #${pr.number} is already ${pr.state.toLowerCase()}.` }
  const closed = await cliAnswer(['close', String(pr.number)], read.cwd)
  forgetRequests(read.cwd, read.branch)
  if (!closed.ok) return { ok: false, error: `Could not close the pull request: ${closed.error}` }
  if (read.branch !== undefined) holdRequest(read.cwd, read.branch, { ...pr, state: 'CLOSED' })
  return noted(host, sessionId, `Pull request #${pr.number} closed`, { ok: true, said: `Closed PR #${pr.number}.` })
})

/** The project's page on GitHub; none for a project whose origin is not there. */
export const home = read(async (host: RpcHost): Promise<{ url?: string }> => {
  if (!(await host.project())) return {}
  const url = await homeUrlFor(host.root).catch(() => undefined)
  return url !== undefined ? { url } : {}
})

/** The private repository a project with no origin would be given on GitHub, `<account>/<folder>`; none for one that has an origin, or no account to create it with. */
export const repositoryOffer = read(async (host: RpcHost): Promise<{ repository?: string }> => {
  if (!(await host.project())) return {}
  const offer = await cliAnswer(['create', '--check'], host.root)
  const repository = offer.ok ? (offer.output as { repository?: unknown }).repository : undefined
  return typeof repository === 'string' ? { repository } : {}
})

/** Create that repository, set it as the project's origin and push the project to it. */
export const createRepository = act(async (host: RpcHost): Promise<Pressed> => {
  if (!(await host.project())) return { ok: false, error: 'A session with no project has no repository to create.' }
  const created = await cliAnswer(['create'], host.root)
  return created.ok ? { ok: true, said: `Created ${String((created.output as { repository?: unknown }).repository ?? 'the repository')}.` } : { ok: false, error: `${created.error.charAt(0).toUpperCase()}${created.error.slice(1)}` }
})

/**
 * Where a pull request of the project's next session goes, for its launcher: the main branch, and the
 * branch the session starts from (git-branches' `START_FROM` pick) where that is another branch origin
 * has, which a request goes into unless the person picks the main branch. Nothing for a session
 * with no project or a project with no remote.
 */
export const prTarget = read(async (host: RpcHost): Promise<{ main?: string; start?: string }> => {
  const project = await host.project()
  if (!project) return {}
  const [origin, picks] = await Promise.all([originDefaultBranch(host.root).catch(() => undefined), host.settings.get(START_FROM)])
  if (origin === undefined) return {}
  const main = origin.slice('origin/'.length)
  const pick = picks[project.id]
  const branch = pick === undefined ? undefined : pick.kind === 'local' ? await currentBranch(host.root).catch(() => undefined) : pick.branch
  if (branch === undefined || branch === main) return { main }
  // A branch of this computer origin does not have takes no pull request: it goes into the main branch.
  const onOrigin = pick?.kind === 'published' || (await nodeGitRunner()(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], host.root).then(() => true, () => false))
  return onOrigin ? { main, start: branch } : { main }
})

/** The request a working session's branch has: its open one, else the newest it opened since the session started; none where GitHub has not said. */
async function branchRequest(root: string, branch: string, since: string): Promise<{ number: number; url: string } | undefined> {
  const read = await cachedPrsForBranch(root, branch, undefined, { wait: true }).catch(() => undefined)
  const pr = read?.value ? pickSessionPr(read.value, since, 'latest') : undefined
  return pr && { number: pr.number, url: pr.url }
}

/**
 * The requests a working session's agent opened since it started from any branch of its copies of other
 * repositories, by its account, each with its copy's name: a copy is the session's alone, and a
 * request from a second copy made in it (`branches create`) is the session's as much as the one
 * from the copy's own branch (vikejs/vike#3858, #2577). Its record names them once it ends.
 */
async function openedInCopies(sessionId: string, since: string, account: string | undefined): Promise<CopyPullRequest[]> {
  const folder = sessionFolder(sessionsHome(), sessionId)
  const read = await Promise.all(
    (await sessionCopies(sessionId).catch(() => [])).map(async repo => {
      const dir = join(folder, repo)
      const branches = await localBranches(dir)
      if (branches.length === 0) return []
      // The copy's repository listed once a minute at most, as the project's is (`cachedPrStates`).
      await cachedPrStates(dir).catch(() => undefined)
      return (await requestsReadOn(dir, branches, since, account)).map(pr => ({ repo, ...pr }))
    }),
  )
  return read.flat()
}

/**
 * The requests a working session's agent noted as it opened them with `github open` (`opened.ts`), from
 * wherever it opened them: the project's own (`own`), and other repositories' (`elsewhere`), each by
 * its repository's name, a clone it made outside its session among them (#2664). Its record names
 * them once its turn ends.
 */
async function notedRequests(root: string, copy: string, sessionId: string): Promise<{ own: PullRequest[]; elsewhere: CopyPullRequest[] }> {
  const noted = await readOpened(openedNoteIn(copy, sessionId))
  if (noted.length === 0) return { own: [], elsewhere: [] }
  const home = await homeUrlFor(root).catch(() => undefined)
  return {
    own: noted.filter(pr => isRequestOf(pr.url, home)).map(({ number, url }) => ({ number, url })),
    elsewhere: noted.filter(pr => !isRequestOf(pr.url, home)),
  }
}

/** Read how the requests of the repository a request at `url` is in stand, and its open ones' checks, by its name on GitHub: one with no folder here. */
async function statesOfRepository(url: string, cwd: string): Promise<void> {
  const repository = repositoryOf(url)
  if (repository === undefined) return
  void readNamed([url], { cwd, slug: repository.slug })
  await Promise.all([cachedRepositoryStates(repository.slug, repositoryGitHost(repository.slug, cwd)).catch(() => undefined), cachedChecks(cwd, repository.slug)])
}

/** One of a session's pull requests, and how it stands, as GitHub last said; no state for one it has not said. */
export interface SessionPr {
  number: number
  url: string
  state?: PullRequestState
}

/**
 * The session's pull requests, oldest first: the ones it opened before, the one its record names, then
 * its copies' (`copyPrs`), each with how it stands. A working session's record names none it opened
 * since it started: they are read off its copy, the one on the branch it is on now and the ones
 * on the branches it left (a session sent one task after another, each on a branch of its own, all
 * in one session), the ones its agent opened from any branch of its copies (`openedInCopies`), and the
 * ones it noted as it opened them from anywhere else, a clone outside its session (`notedRequests`), and
 * kept as its own (`keepOwner`) for the lists of sessions, which mark
 * them on its row: its page, its Changes and its row in the sidebar show a request as soon as it is opened.
 * Read every few seconds while the session's page shows (`ReadPrs`).
 */
export const sessionPrs = read(async (host: RpcHost, { sessionId }: { sessionId: string }): Promise<SessionPr[]> => {
  if (!isSessionId(sessionId)) return []
  const session = await sessionOf(host, sessionId)
  if (!session) return []
  const copies = (session.copyPrs ?? []).filter(pr => pr.url !== session.pr?.url)
  const since = session.startedAt
  const working = session.status === 'working'
  // The project's own folder is no copy of the session's: the branches it was on since are the person's. The session's log, and its notes, are in its own folder.
  const inFolder = worksInFolder(session.options)
  const copy = working && !inFolder ? session.folder : undefined
  const notesIn = working && inFolder ? copyPath(host.root, sessionId) : copy
  const branch = session.branch
  const account = session.options?.github?.account
  const [left, current, copiesOpened, noted] = await Promise.all([
    copy !== undefined ? branchesWorked(copy, since, sessionId).then(names => names.filter(name => name !== branch)) : [],
    copy !== undefined && branch !== undefined && !session.pr ? branchRequest(host.root, branch, since) : undefined,
    working ? openedInCopies(sessionId, since, account) : [],
    notesIn !== undefined ? notedRequests(host.root, notesIn, sessionId) : { own: [], elsewhere: [] },
  ])
  const othersOpened = [...copiesOpened, ...noted.elsewhere]
  if (!session.pr && !session.earlierPrs?.length && copies.length === 0 && left.length === 0 && !current && othersOpened.length === 0 && noted.own.length === 0) return []
  // Each copy is its own repository on GitHub: its requests are read where it is, for their states;
  // one with no folder here, opened from a clone gone since, by its repository's name on GitHub (#2664).
  // Their open ones' checks and conflicts too, each repository's in one read, while the page shows: the marks beside their numbers
  // fill as they end. A read that lands after this answer tells the lists itself (`onPrMoved`), not at the page's next ask.
  // Those older than their repository's listing are read by their numbers, behind this answer.
  void readNamed([...(session.earlierPrs ?? []), ...noted.own, ...(session.pr ? [session.pr] : [])].map(pr => pr.url), { cwd: host.root })
  const [states] = await Promise.all([
    cachedPrStates(host.root).catch(() => undefined),
    cachedChecks(host.root),
    ...copies.map(async pr => {
      const at = await workAt(host.root, sessionId, session, pr.repo).catch(() => undefined)
      if (at) {
        void readNamed([pr.url], { cwd: at.cwd })
        await Promise.all([cachedPrStates(at.cwd).catch(() => undefined), cachedChecks(at.cwd)])
      } else await statesOfRepository(pr.url, host.root)
    }),
    ...noted.elsewhere.map(pr => statesOfRepository(pr.url, host.root)),
  ])
  // Only its account's: a request on a branch it moved through to review it is the contributor's (`openedByAccount`), as its record keeps at its end.
  const leftOn = await requestsReadOn(host.root, left, since, account)
  const own = session.pr ?? current
  // The project's, then each copy's: a session with no project has only its copies'.
  const listed = [...(session.earlierPrs ?? []), ...leftOn, ...noted.own].filter(pr => pr.url !== own?.url)
  const prs = [...listed.filter((pr, at) => listed.findIndex(other => other.url === pr.url) === at), ...(own ? [own] : []), ...keptByCopy(copies, othersOpened)]
  if (prs.length === 0) return []
  const ours = [...leftOn, ...noted.own, ...(current ? [current] : [])].map(({ url }) => ({ url }))
  keepOwner(sessionId, [...othersOpened.filter(pr => !ours.some(own => own.url === pr.url)).map(({ url, repo }) => ({ url, repo })), ...ours])
  return prs.map(pr => {
    const state = states?.get(pr.url)?.state
    return { number: pr.number, url: pr.url, ...(state ? { state } : {}) }
  })
})

/** The sessions asked here to fix a request's failed checks, by id, with the request's address and when, until they are seen not working again: their hover says "Fixing…" meanwhile. */
const fixAsked = new Map<string, { url: string; at: number }>()

/** How long a session just asked is taken to be starting on it, not working yet: the message wakes it a moment later. */
const FIX_STARTING_MS = 30_000

/** What the hover of a request's failed checks says: whether a press here asked the session to fix them, the session working on it since. */
export interface ChecksHelp {
  asked: boolean
}

/** Whether `url` names one of the session's requests: one its record keeps (the one it is on, the ones before it, its copies'), or one GitHub lists from the branch it is on, which its record may not name yet. */
function isSessionsRequest(session: SessionSummary | undefined, url: string): boolean {
  if (session?.pr?.url === url || (session?.earlierPrs ?? []).some(pr => pr.url === url) || (session?.copyPrs ?? []).some(pr => pr.url === url)) return true
  const listed = requestAt(url)
  return listed !== undefined && session?.branch !== undefined && listed.branch === session.branch
}

/** What the hover of the session's request at `url` offers for its conflict and its failed checks ({@link ChecksHelp}). */
export const checksHelp = read(async (host: RpcHost, { sessionId, url }: { sessionId: string; url: string }): Promise<ChecksHelp> => {
  if (!isSessionId(sessionId) || typeof url !== 'string') return { asked: false }
  const session = await sessionOf(host, sessionId)
  return { asked: fixAskedOf(sessionId, session) === url }
})

/** The request a press here asked the session to fix, while it is taken to be on it: starting, or working since. */
function fixAskedOf(sessionId: string, session: SessionSummary | undefined): string | undefined {
  const asked = fixAsked.get(sessionId)
  if (asked !== undefined && session?.status !== 'working' && Date.now() - asked.at > FIX_STARTING_MS) fixAsked.delete(sessionId)
  return fixAsked.get(sessionId)?.url
}

/**
 * Ask the session to fix its request: it goes on with its conflict with the branch it goes into and each
 * failed check, in the words an automation that hands them tells them in (`FIX_CHECK_ASK`), with each check's log.
 * Refused while the session works: it is told one thing to fix at a time, and what an automation handed it may be what it is on.
 */
export const fixPr = act(async (host: RpcHost, { sessionId, url }: { sessionId: string; url: string }): Promise<Pressed> => {
  if (!isSessionId(sessionId) || typeof url !== 'string') return { ok: false, error: 'Unknown session.' }
  const session = await sessionOf(host, sessionId)
  if (session?.status === 'working') return { ok: false, error: 'This session is still working: ask again once it has finished.' }
  if (!isSessionsRequest(session, url)) return { ok: false, error: 'That pull request is not this session’s.' }
  const read = checksRead(url)
  const failed = (read?.checks ?? []).filter(check => check.state === 'failed')
  const conflictsWith = read?.conflictsWith
  if (failed.length === 0 && conflictsWith === undefined) return { ok: false, error: 'That pull request has no conflict and no failed check.' }
  const number = Number(url.match(/\/pull\/(\d+)/)?.[1])
  const logs = await Promise.all(failed.map(async check => {
    const said = check.url !== undefined ? await cliAnswer(['check-log', check.url], host.root).catch(() => undefined) : undefined
    const log = said?.ok ? (said.output as { log?: unknown } | undefined)?.log : undefined
    return { name: check.name, url: check.url, ...(typeof log === 'string' ? { log } : {}) }
  }))
  const own = session?.options?.github?.calledOn !== url
  try {
    await projectSessions(host).say(sessionId, { kind: 'message', text: fixText({ number, url }, own, { conflictsWith, failed: logs }) })
    fixAsked.set(sessionId, { url, at: Date.now() })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: `Could not ask the agent to fix it: ${err instanceof Error ? err.message : String(err)}` }
  }
})
