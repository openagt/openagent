import { realpath, stat } from 'node:fs/promises'
import { START_FROM, type StartFrom } from './start-from.js'
import { deleteBranch, worktreeSize } from './worktree.js'
import { pushBranchByName } from './push.js'
import { originGit } from './origin-git.js'
import { mergeBranch } from './merge.js'
import { readFolderHandoff, readHandoff, sessionCopies, reposOfCopies, workAt, type CopyRepo, type Handoff } from './handoff.js'
import { updateFolder } from './folder-behind.js'
import { bringRefusalLine, mergeRefusalLine, pushRefusalLine } from './cli.js'
import { checkoutDir, reclaimSession, reclaimRefusalLine } from './session-checkout.js'
import { isAgentBranch, changedInFolder, worksInFolder } from '@openagt/sessions/folder'
import { isAbsolute, join } from 'node:path'
import { bringBranch } from './bring.js'
import { checkoutRoot, errorMessage, gitReason, nodeGitRunner, originDefaultBranch, type GitRunner, currentBranch, isWorktreeRoot, isBranchName } from '@openagt/git'
import { projectSessions, isSessionId, type SessionSummary } from '@openagt/sessions'
import { act, read, type RpcHost } from '@openagt/ui/rpc'
import { readGitStatus } from './git-status.js'
import { branchesOnOrigin } from './origin-branches.js'
import { gitAccountsOf } from '@openagt/git/plugin'

// git-branches' server part (`@openagt/ui/rpc`): what its places in the dashboard read and do.
// The project's row above a session's message box reads where the session works (`worktree`) while it
// works, and once it has ended what its branch holds (`handoff`), and offers its next steps: Commit (said to the session, which commits its own work), Publish branch,
// Merge on this computer, a copy's work brought back to its folder, uncommitted work discarded, and
// work the person does not want set aside, so it waits on them no more.
// The session's menu offers Remove worktree for a checkout the session kept. The row above the box
// says, and in the launcher picks, the branch a session starts from; and a project's folder behind its
// remote is brought up. Every talk with a remote goes as an account of OpenAgent's
// (`gitAccountsOf`), never the person's own login.


/** What a press answered: done, with what it did in a few words, or why not, in words for the person. */
export type Pressed = { ok: true; said?: string } | { ok: false; error: string }

/** A press's answer, and once it did what it did, its words in the session's log, by whoever pressed it: "Branch pushed by Rom". */
async function noted<P extends Pressed>(host: RpcHost, sessionId: string, act: string, pressed: P): Promise<P> {
  if (pressed.ok) await projectSessions(host).note(sessionId, act)
  return pressed
}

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

/** What the bar says of a session's work, and of a copy's (`repo`, by its name in the session's folder): what its branch holds. */
export const handoff = read(async (host: RpcHost, { sessionId, repo }: { sessionId: string; repo?: string }): Promise<Handoff | null> => {
  if (!isSessionId(sessionId)) return null
  const session = await sessionOf(host, sessionId)
  if (repo === undefined && worksInFolder(session?.options)) return readFolderHandoff(host.root, sessionId).catch(() => null)
  const at = await workAt(host.root, sessionId, session, repo)
  return (at && (await readHandoff(at).catch(() => undefined))) ?? null
})

/** Where a session works, for its project's row: its checkout while it has one, and the branch its work is on. */
export interface Worktree {
  /** The folder the session works in while it exists, its own checkout or the project's folder: where it is, and whether it holds uncommitted changes. */
  checkout?: { path: string; dirty: boolean }
  /** The branch the session's work is on: its checkout's while it has one, else the one its record names. */
  branch?: string
}

/**
 * Where a session is working (#798): the checkout it has, its branch, and whether it is holding
 * uncommitted changes. A session with a checkout of its own has no tree left to be clean or dirty once
 * that is gone: the answer is then only the branch its record names, never the project's own folder
 * (the person's branch, their "clean") as the session's. A session that works in the project's folder is
 * answered with that folder. Nothing for a session its host does not know.
 */
export const worktree = read(async (host: RpcHost, { sessionId }: { sessionId: string }): Promise<Worktree | null> => {
  if (!isSessionId(sessionId)) return null
  const session = await sessionOf(host, sessionId)
  const path = session?.checkout
  // Read only while the checkout's own `.git` is there: without it git reads the project's
  // checkout the session's folder sits in, and answered with the person's branch as the session's.
  const linked = path !== undefined && (await stat(join(path, '.git')).then(() => true, () => false))
  const status = linked ? await readGitStatus(path).catch(() => undefined) : undefined
  if (path === undefined || !status) {
    // With no checkout the record is the only witness. So it is for a checkout git cannot read: the
    // session's clean-up is removing it, and an answer without its branch put the row away until the next read.
    if (!session) return null
    return session.branch !== undefined ? { branch: session.branch } : {}
  }
  // In the project's own folder, what is uncommitted is the person's too: dirty is what the session changed there.
  const dirty = worksInFolder(session?.options) ? (await changedInFolder(host.root, sessionId).catch(() => [])).length > 0 : status.dirty
  return { checkout: { path, dirty }, branch: status.branch }
})

/** The names of the session's copies of repos, in its folder: each has a row of its own in the panel above the box. */
export const copies = read(async (_host: RpcHost, { sessionId }: { sessionId: string }): Promise<string[]> => (isSessionId(sessionId) ? sessionCopies(sessionId) : []))

/** The session's copies of repos with the address each is a copy of: the Activity panel's Environment lists them. */
export const repos = read(async (_host: RpcHost, { sessionId }: { sessionId: string }): Promise<CopyRepo[]> => (isSessionId(sessionId) ? reposOfCopies(sessionId) : []))

/** What the Commit press says to the session: it commits its own work, in its own words. */
export const COMMIT_ASK = 'Commit your work.'

/** The same to a session that works in the project's folder, where the person's own changes are too. */
export const COMMIT_IN_FOLDER_ASK = 'Commit your work, on the branch the folder is on: the changes you made, and none of mine.'

/** The sessions asked to commit, by id, with when, until they are seen not working again: what the bar says while the agent does it. */
const commitAsked = new Map<string, number>()

/** How long a session just asked is taken to be starting on it, not working yet: the message wakes it a moment later. */
const COMMIT_STARTING_MS = 30_000

/** Whether the session was asked to commit and has not begun on it: a second press, here or in another tab, asks nothing more. */
function commitWaits(sessionId: string, session: SessionSummary | undefined): boolean {
  const asked = commitAsked.get(sessionId)
  return asked !== undefined && Date.now() - asked < COMMIT_STARTING_MS && Date.parse(session?.promptedAt ?? '') < asked
}

/**
 * Ask the session to commit what it left uncommitted: the agent commits, not the dashboard. It knows
 * what it changed and writes the message, and nothing is committed on its behalf.
 */
export const commit = act(async (host: RpcHost, { sessionId }: { sessionId: string }): Promise<Pressed> => {
  if (!isSessionId(sessionId)) return { ok: false, error: 'Unknown session.' }
  try {
    const session = await sessionOf(host, sessionId)
    if (commitWaits(sessionId, session)) return { ok: true }
    commitAsked.set(sessionId, Date.now())
    await projectSessions(host).say(sessionId, { kind: 'message', text: worksInFolder(session?.options) ? COMMIT_IN_FOLDER_ASK : COMMIT_ASK })
    return { ok: true }
  } catch (err) {
    commitAsked.delete(sessionId)
    return { ok: false, error: `Could not ask the agent to commit: ${errorMessage(err)}` }
  }
})

/**
 * Whether the session is doing what a Commit press asked: asked from this dashboard, and working since.
 * The ask is forgotten once the session is seen not working: what its branch holds then says the rest.
 */
export const committing = read(async (host: RpcHost, { sessionId }: { sessionId: string }): Promise<boolean> => {
  if (!isSessionId(sessionId) || !commitAsked.has(sessionId)) return false
  const session = await sessionOf(host, sessionId)
  if (session?.status === 'working') return true
  if (!commitWaits(sessionId, session)) commitAsked.delete(sessionId)
  return false
})

/**
 * Publish the session's branch, or a copy's: pushed to origin under the clean rule (what is pushed is
 * what is committed), as an account of OpenAgent's. A branch only origin has is already there. The
 * module answering for origin's git host pushes it where its account pushes (`AccountAccess.push`), as its own Open PR does: an account that cannot write to the project pushes to its fork.
 */
export const push = act(async (host: RpcHost, { sessionId, repo }: { sessionId: string; repo?: string }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const at = await workAt(host.root, sessionId, ended.session, repo)
  if (at?.branch === undefined) return { ok: false, error: 'This session has no branch to push.' }
  const git = await originGit(at.cwd, gitAccountsOf(host.plugins).git)
  if (!git) return { ok: false, error: 'OpenAgent could not use any account to push this branch. Add one in Settings › Accounts or, if there is one, check your connection and try again.' }
  const act = repo !== undefined ? `${repo}'s branch pushed` : 'Branch pushed'
  const byHost = await gitAccountsOf(host.plugins).push(at.cwd, at.branch)
  if (byHost !== undefined) return noted(host, sessionId, act, byHost.ok ? { ok: true, said: byHost.fork !== undefined ? `Pushed to ${byHost.fork}.` : 'Pushed.' } : { ok: false, error: `Could not push the branch: ${byHost.error}` })
  const pushed = await pushBranchByName(at.cwd, at.branch, git)
  return noted(host, sessionId, act, pushed.ok ? { ok: true, said: 'Pushed.' } : { ok: false, error: `Could not push the branch: ${pushRefusalLine(at.branch, pushed)}` })
})

/**
 * Merge the session's branch into the project's default branch, on this computer: how the work reaches
 * the project's own folder where there is no remote to push to. The branch goes once its work is
 * in, and the session's record keeps its last commit and the commit its work began at, so what it
 * changed is still read.
 */
export const merge = act(async (host: RpcHost, { sessionId }: { sessionId: string }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const branch = ended.session?.branch
  if (branch === undefined) return { ok: false, error: 'This session has no branch to merge.' }
  const merged = await mergeBranch(host.root, branch)
  if (!merged.ok) return { ok: false, error: `Could not merge the branch: ${mergeRefusalLine(merged)}` }
  const said = `Merged into ${merged.into}.`
  await projectSessions(host).note(sessionId, `Merged into ${merged.into}`)
  // The session's own checkout still held its branch: its work is in, so both go, as they would have without the checkout.
  if (!merged.deleted && isAgentBranch(branch)) {
    const git = nodeGitRunner()
    const reclaimed = await reclaimSession(host.root, sessionId, git, ended.session?.facts?.['git-branches']?.baseCommit).catch(() => undefined)
    if (reclaimed?.ok && (reclaimed.branchesDeleted?.includes(branch) || (await deleteBranch(host.root, branch, git)))) merged.deleted = true
  }
  if (!merged.deleted) return { ok: true, said }
  try {
    // Its work is read from the commit it landed as once the branch is gone, measured from where it began.
    await projectSessions(host).record(sessionId, { 'git-branches': { landed: merged.commit, baseCommit: merged.from } })
    return { ok: true, said }
  } catch (err) {
    // The merge is in whatever the record says; a record that could not be written is said, since the page reads the record.
    return { ok: false, error: `Merged into ${merged.into}, but could not record it on the session: ${errorMessage(err)}` }
  }
})

/**
 * Bring a copy of a repo with no remote back to the folder it was copied from: its branch added
 * there, and with `merge` merged into that folder's default branch. The copy's own default branch
 * then holds the work, so its row reads it as merged.
 */
export const bring = act(async (host: RpcHost, { sessionId, repo, merge: andMerge }: { sessionId: string; repo: string; merge?: boolean }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const at = await workAt(host.root, sessionId, undefined, repo)
  if (at?.branch === undefined) return { ok: false, error: "The session's copy of this repo is on no branch." }
  const brought = await bringBranch(at.cwd, at.branch, andMerge ? { merge: true } : {})
  return noted(host, sessionId, andMerge ? `${repo} merged into its original folder` : `${repo}'s branch added to its original folder`, brought.ok ? { ok: true } : { ok: false, error: `${andMerge ? 'Could not merge the branch' : 'Could not add the branch'}: ${bringRefusalLine(brought)}` })
})

/**
 * Discard what the session's checkout, or a copy, left uncommitted: its changed files put back as the
 * branch has them, the new ones deleted. The branch and its commits stay. A person's call, asked
 * first: nothing of it can be brought back. Never in the project's folder, where a session's changes
 * are among the person's own.
 */
export const discard = act(async (host: RpcHost, { sessionId, repo }: { sessionId: string; repo?: string }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  if (repo === undefined && worksInFolder(ended.session?.options)) return { ok: false, error: "This session works in the project's folder, where your own changes are too: discard them there yourself." }
  const checkout = repo === undefined ? await checkoutDir(host.root, sessionId) : (await workAt(host.root, sessionId, undefined, repo))?.cwd
  if (checkout === undefined) return { ok: false, error: 'This session no longer has a folder of its own to discard changes in.' }
  const git = nodeGitRunner()
  // In a folder that is no checkout, git would act on the repository around it: the project's folder.
  if (!(await isWorktreeRoot(checkout, git))) return { ok: false, error: 'This session no longer has a folder of its own to discard changes in.' }
  try {
    await git(['reset', '--quiet', '--hard', 'HEAD'], checkout)
    await git(['clean', '--quiet', '-fd'], checkout)
    return noted(host, sessionId, repo !== undefined ? `${repo}'s uncommitted changes discarded` : 'Uncommitted changes discarded', { ok: true, said: 'Discarded the uncommitted changes.' })
  } catch (err) {
    return { ok: false, error: `Could not discard the changes: ${gitReason(err)}` }
  }
})

/**
 * Discard the work the session's branch holds, or a copy's, as far as waiting goes: the person does not
 * want it, and it waits on them no more ("Needs push" in every list of what waits). Nothing of it
 * goes: the session's record keeps the branch's last commit as set aside (`GitBranchesFacts.setAside`),
 * and the branch, its commits and the session stay, its steps still there to take. A commit made on
 * the branch since is new work, and waits again.
 */
export const setAside = act(async (host: RpcHost, { sessionId, repo }: { sessionId: string; repo?: string }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const at = await workAt(host.root, sessionId, ended.session, repo)
  const tip = (at && (await readHandoff(at).catch(() => undefined)))?.commits[0]?.sha
  if (tip === undefined) return { ok: false, error: 'This session has no commits to discard.' }
  const kept = ended.session?.facts?.['git-branches']?.setAside ?? []
  try {
    if (!kept.includes(tip)) await projectSessions(host).record(sessionId, { 'git-branches': { setAside: [...kept, tip] } })
    return noted(host, sessionId, repo !== undefined ? `${repo}'s work discarded, its branch kept` : 'Work discarded, its branch kept', { ok: true, said: 'Discarded. The branch is kept.' })
  } catch (err) {
    return { ok: false, error: `Could not discard it: ${errorMessage(err)}` }
  }
})

/** The checkout a finished session kept, for Remove worktree: whether there is one, and its size on disk. A working session's is in use, and offers none. */
export const checkout = read(async (host: RpcHost, { sessionId }: { sessionId: string }): Promise<{ kept: boolean; sizeBytes?: number }> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return { kept: false }
  const dir = await checkoutDir(host.root, sessionId)
  if (dir === undefined || !(await isWorktreeRoot(dir))) return { kept: false }
  const sizeBytes = await worktreeSize(dir).catch(() => undefined)
  return { kept: true, ...(sizeBytes !== undefined ? { sizeBytes } : {}) }
})

/**
 * Remove the checkout a finished session kept (#752): only what is committed may go, by the rule the
 * session's own clean-up goes by; its branch stays on this computer, nothing pushed, and goes with it
 * only when it holds nothing of its own. Refused while the session works: Stop ends a session.
 */
export const removeCheckout = act(async (host: RpcHost, { sessionId }: { sessionId: string }): Promise<Pressed> => {
  const ended = await endedSession(host, sessionId)
  if ('refused' in ended) return ended.refused
  const removed = await reclaimSession(host.root, sessionId, nodeGitRunner(), ended.session?.facts?.['git-branches']?.baseCommit).catch((err: unknown) => ({ ok: false as const, reason: 'failed' as const, detail: errorMessage(err) }))
  if (removed.ok) return noted(host, sessionId, 'Worktree removed', { ok: true, said: 'Removed the worktree.' })
  return { ok: false, error: `Could not remove the worktree: ${'detail' in removed ? removed.detail : reclaimRefusalLine(sessionId, removed)}` }
})

/** Where the project's sessions can start from: its main branch, the branch its folder is on, and the pick every next session starts from. */
export interface StartPlaces {
  /** Origin's default branch, by its short name. */
  main: string
  /** The branch the project's folder is on. */
  local: string
  /** The pick every next session starts from; none for the main branch. */
  pick?: StartFrom
}

/**
 * Where the project's sessions can start from, read locally, never fetched; `null` where there is no
 * pick to make: a project with no remote, or a folder on no branch, starts where it is.
 */
export const startPlaces = read(async (host: RpcHost, _input: object): Promise<StartPlaces | null> => {
  const project = await host.project()
  if (!project) return null
  const [main, local, picks] = await Promise.all([originDefaultBranch(host.root), currentBranch(host.root), host.settings.get(START_FROM)])
  if (main === undefined || local === undefined) return null
  const pick = picks[project.id]
  return { main: main.slice('origin/'.length), local, ...(pick ? { pick } : {}) }
})

/**
 * The branches a session can start from besides the main branch and the folder's, read live from
 * origin each time the menu opens: all of origin's but its main branch, which the menu lists
 * first. `branches` is absent where origin could not be read.
 */
export const startBranches = read(async (host: RpcHost, _input: object): Promise<{ branches?: string[]; local?: string[] }> => {
  const git = await originGit(host.root, gitAccountsOf(host.plugins).git)
  const [listed, main, own] = await Promise.all([git ? branchesOnOrigin(host.root, git) : undefined, originDefaultBranch(host.root), localBranches(host.root)])
  const branches = listed?.filter(branch => `origin/${branch}` !== main)
  // The folder's own branches that origin lacks: one never pushed is one to start from too.
  const local = own.filter(branch => !listed?.includes(branch))
  return { ...(branches ? { branches } : {}), ...(local.length > 0 ? { local } : {}) }
})

/**
 * The branches of the project's folder that hold commits its main branch lacks, newest first, but the one the folder
 * is on (its own row in the menu) and the sessions' own (`agent-…`): read locally, never fetched.
 */
async function localBranches(dir: string, git: GitRunner = nodeGitRunner()): Promise<string[]> {
  const [listed, main, on] = await Promise.all([
    git(['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads/'], dir).catch(() => ''),
    originDefaultBranch(dir).catch(() => undefined),
    currentBranch(dir).catch(() => undefined),
  ])
  const names = listed.split('\n').map(name => name.trim()).filter(name => name !== '' && name !== on && name !== main?.slice('origin/'.length) && !isAgentBranch(name))
  const ahead = await Promise.all(names.map(async name => (main === undefined ? true : Number((await git(['rev-list', '--count', `refs/remotes/${main}..refs/heads/${name}`], dir).catch(() => '0')).trim()) > 0)))
  return names.filter((_, at) => ahead[at])
}

/**
 * The branches a copy of the repo in `folder` can start from, read live from its origin as an
 * account of OpenAgent's: its main branch, origin's default, and the others. `branches` is absent where origin could not be read; nothing at all
 * for a folder that is no repository's top, or one with no origin.
 */
export const repoBranches = read(async (host: RpcHost, { folder }: { folder: string }): Promise<{ main?: string; branches?: string[] }> => {
  if (typeof folder !== 'string' || !isAbsolute(folder)) return {}
  const top = await checkoutRoot(folder).catch(() => undefined)
  if (top === undefined || (await realpath(top).catch(() => top)) !== (await realpath(folder).catch(() => folder))) return {}
  const main = (await originDefaultBranch(folder).catch(() => undefined))?.slice('origin/'.length)
  const git = await originGit(folder, gitAccountsOf(host.plugins).git)
  const listed = git ? await branchesOnOrigin(folder, git) : undefined
  return { ...(main !== undefined ? { main } : {}), ...(listed ? { branches: listed.filter(branch => branch !== main) } : {}) }
})

/** Pick where every next session of the project started on this computer starts from; none: the main branch. */
export const pickStart = act(async (host: RpcHost, { pick }: { pick?: StartFrom }): Promise<Pressed> => {
  const project = await host.project()
  if (!project) return { ok: false, error: 'A session with no project starts from no branch.' }
  if (pick !== undefined && !(pick.kind === 'local' || ((pick.kind === 'published' || pick.kind === 'branch') && isBranchName(pick.branch)))) return { ok: false, error: 'That is no branch to start from.' }
  const { [project.id]: _was, ...others } = await host.settings.get(START_FROM)
  await host.settings.set(START_FROM, pick ? { ...others, [project.id]: pick.kind === 'local' ? { kind: 'local' } : { kind: pick.kind, branch: pick.branch } } : others)
  return { ok: true }
})

/**
 * Where a session started and works, as its record can vouch for it: `from`, the branch it was
 * told, by name, or origin's default branch, by the name it has in the project's clone, for a session
 * that made its own branch and was told none; nothing for a session given a branch that exists, which
 * began on another session's work, or one from before these were written down. `on`, the branch it
 * works on now, which its agent renames.
 */
export const startedFrom = read(async (host: RpcHost, { sessionId }: { sessionId: string }): Promise<{ from?: string; on?: string }> => {
  if (!isSessionId(sessionId)) return {}
  const session = await sessionOf(host, sessionId)
  const on = session?.branch !== undefined ? { on: session.branch } : {}
  if (session?.base !== undefined) return { from: session.base.replace(/^origin\//, '').replace(/^refs\/heads\//, ''), ...on }
  if (session?.facts?.['git-branches']?.baseCommit === undefined) return on
  const main = (await originDefaultBranch(host.root).catch(() => undefined))?.slice('origin/'.length)
  return { ...(main !== undefined ? { from: main } : {}), ...on }
})

/** Bring the project's folder up to its remote's main branch: a fast-forward, or git's refusal in its words. */
export const updateProjectFolder = act(async (host: RpcHost, _input: object): Promise<Pressed> => {
  const updated = await updateFolder(host.root)
  return updated.ok ? { ok: true, said: 'Pulled: the folder is up to date.' } : { ok: false, error: `Could not pull: ${updated.error}` }
})
