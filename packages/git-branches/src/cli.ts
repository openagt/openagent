import { basename, resolve } from 'node:path'
import { realpath, stat } from 'node:fs/promises'
import { SESSION_ID_ENV, agentBranchName, sessionIdFromFolder, isSafeSessionId, projectRoot, worktreeDirEntries, worktreePath, sessionFolder, isInFolder } from '@openagt/sessions/folder'
import { sessionsHome } from '@openagt/local-data'
import { checkoutRoot, nodeGitRunner, type GitRunner, currentBranch, isWorktreeRoot, worktreeBranch } from '@openagt/git'
import { Refused, UsageError, inRepo, parseCommandArgs, runCommandLine, helpRows, helpText, GIT_FAILED, type Command } from '@openagt/command'
import { addProject, addRefusalLine, copyReadyCommands, projectsOf, readyCopy } from './add.js'
import { sessionNameOf } from './branch-names.js'
import { branchPushed, worktreeClean, worktreeSize } from './worktree.js'
import { nameBranch, type NameBranchRefusal } from './name.js'
import { createCheckout, attachCheckout } from './checkout.js'
import { markSessionBranch } from './session-branch.js'
import { reconcileBranchLinks } from './branch-links.js'
import { pushBranchByName, pushCheckout, type PushOutcome } from './push.js'
import { latestRefusalLine } from './latest.js'
import { mergeBranch, type MergeOutcome } from './merge.js'
import { bringBranch, type BringOutcome } from './bring.js'
import { readBranchStates } from './branch-state.js'
import { readBranchesAhead } from './branch-ahead.js'
import { discardSession, reclaimSession, reclaimRefusalLine } from './session-checkout.js'

/**
 * The command line over the package (#1725): the same functions a caller's code calls, for an agent
 * (and a person) in a shell. One implementation, every surface a caller. It answers as every
 * OpenAgent command does (`runCommandLine`); a refusal here is a rule saying no: a dirty tree, a
 * name that is not a session name.
 *
 * Where the project is comes from the working directory: for every command that acts on the
 * project (`create`, `attach`, `show`, `ahead`, `list`, `remove`, `prune`, and `push --branch`) it is
 * the checkout whose `.branches/` the working directory is under, else the checkout itself — so
 * the same command works from inside an agent's checkout; the commands that act on one checkout
 * (`name`, `status`, a bare `push`) act on the one the working directory is in.
 *
 * Git only (#1820): what the project's git host does with a pushed branch, the pull request and its
 * merge, is the git host package's own command; this one never names it.
 */

export const USAGE = `usage: branches <command>

${helpRows([
  ['create <id> [--base <ref>]', 'a checkout for agent <id>, on a fresh branch agent-<id>; a <ref> of refs/remotes/origin/<branch> is fetched first'],
  ['attach <id> <branch> [--base <ref>]', 'a checkout for agent <id>, on an existing branch; one that is gone starts again from <ref>'],
  ['name <name>', `rename this checkout's branch to agent-<name>; prints the name it got`],
  ['status [path]', `the checkout's branch, whether it is clean, whether it is on the remote, and in a session OpenAgent started, its folder (sessionFolder), where a repository other than the project is cloned to be worked on, and whether it works in the project's own folder (projectFolder)`],
  ['show [--from <commit>] <branch>...', 'what each branch holds and where it stands: its commits and files beyond the base, whether it is pushed, merged, and what its checkout left uncommitted; measured from <commit>, the one the branches started from, in place of the default branch; a full commit id in place of a branch is read as a branch that ends there'],
  ['ahead [--from <commit>] <branch>...', 'how many commits of its own each branch has beyond the base, whether it is pushed or was and is gone from origin, whether it is merged, how many paths its checkout left uncommitted: no file lists, every branch in one read'],
  ['push [--branch <b>] [--base <b>]', `push this checkout's branch, or branch <b>, to origin; a dirty checkout is refused. This checkout's branch has origin's latest default branch, or base <b>, the branch its pull request goes into, merged in first (merged names it), so its pull request never conflicts with it as it goes out; one that conflicts is undone and pushes nothing (conflict, with its files): merge it yourself, resolve it, then push`],
  ['merge <branch>', `merge branch <branch> into the default branch, in the project's folder, then delete it; a conflict changes nothing and names the files`],
  ['add <project>', `in a session OpenAgent started, bring in the person's project named <project>, one of the projects handed to the session: a copy of it in the session's folder, on the session's branch, made from origin's default branch; prints where it is (copy), and existing true for a project the session has already; a copy made now is made ready as the session was told (\`ready\`: what each step said, its pushes pointed at the account's fork among them)`],
  ['bring <branch> [--merge]', `in a session's copy of a repo with no remote: add branch <branch> to the folder the copy was made from, changing nothing else there; with --merge, merge it into that folder's default branch too, as merge does`],
  ['list [--sizes]', 'every agent checkout under .branches/'],
  ['remove <id> [--from <commit>]', `reclaim agent <id>'s checkout, once its branch holds everything in it; the branch stays, nothing is pushed; <commit> is the one its branch started from, in place of the default branch`],
  ['       [--discard]', '... or drop it whatever it holds, uncommitted work included; the branch stays'],
  ['prune', 'remove, for every checkout'],
])}

${helpText('JSON on stdout. Exit code 1 for a refusal or a git failure (the reason on stderr), 2 for a usage error.')}`

/** The streams and the working directory a session of the CLI sees. */
export interface CliIo {
  cwd: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

/** Run the CLI: `argv` is everything after the program name. Resolves to the exit code. */
export function runCli(argv: string[], io: CliIo, git: GitRunner = nodeGitRunner()): Promise<number> {
  return runCommandLine(argv, io, { program: 'branches', usage: USAGE, commands: COMMANDS, failure: GIT_FAILED }, io.cwd, git)
}

/**
 * A checkout an agent made for itself, in a session OpenAgent started (`OPENAGENT_SESSION_ID`), is that session's:
 * its branch is marked so (`session-branch.ts`), and the pull request opened from it is read back as the
 * session's, as the one from its own checkout is (#2577). The runner's own checkout is the session's
 * anyway, and is made with no command.
 */
async function markedForSession<T extends { branch: string }>(repo: string, made: T, git: GitRunner): Promise<T> {
  const id = process.env[SESSION_ID_ENV]?.trim()
  if (id) await markSessionBranch(repo, made.branch, id, git)
  return made
}

/**
 * The folder of the session OpenAgent started this agent in (`OPENAGENT_SESSION_ID`), where its copies of other
 * repositories are: one cloned there is the session's, its work and its pull requests read and shown
 * with the session's, where a clone in `/tmp` is no one's (#2664). None outside a session.
 */
function sessionFolderOf(env: NodeJS.ProcessEnv): { sessionFolder?: string } {
  const id = env[SESSION_ID_ENV]?.trim()
  return id && isSafeSessionId(id) ? { sessionFolder: sessionFolder(sessionsHome(), id) } : {}
}

/** Whether `path` is the project's own folder and the session OpenAgent started this agent in (`OPENAGENT_SESSION_ID`) works there, in place of a checkout of its own. */
async function inProjectFolder(path: string, env: NodeJS.ProcessEnv): Promise<{ projectFolder?: true }> {
  const id = env[SESSION_ID_ENV]?.trim()
  return id && (await isInFolder(path, id)) ? { projectFolder: true } : {}
}

const COMMANDS: Record<string, Command<[string, GitRunner]>> = {
  async create(args, cwd, git) {
    const { positionals, values } = parseCommandArgs(args, { base: { type: 'string' } }, 1)
    const sessionId = sessionIdArg(positionals[0]!)
    const repo = await project(cwd, git)
    return { ok: true, ...(await markedForSession(repo, await createCheckout(repo, { sessionId, ...(values.base ? { base: values.base } : {}) }, git), git)) }
  },

  async attach(args, cwd, git) {
    const { positionals, values } = parseCommandArgs(args, { base: { type: 'string' } }, 2)
    const [sessionId, branch] = [sessionIdArg(positionals[0]!), positionals[1]!]
    const repo = await project(cwd, git)
    return { ok: true, ...(await markedForSession(repo, await attachCheckout(repo, { sessionId, branch, ...(values.base ? { base: values.base } : {}) }, git), git)) }
  },

  async name(args, cwd, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const name = positionals[0]!
    const checkout = await inRepo(() => checkoutRoot(cwd, git))
    const outcome = await nameBranch(checkout, name, git)
    if (!outcome.ok) throw new Refused(outcome, NAME_REFUSALS[outcome.reason](name, checkout))
    // The `.branches/<name>` link follows the rename now, not at the next reconcile.
    await reconcileBranchLinks(await projectRoot(checkout, git), { git })
    return outcome
  },

  async status(args, cwd, git) {
    const { positionals } = parseCommandArgs(args, {}, 0, 1)
    const path = positionals[0] ? resolve(cwd, positionals[0]) : await inRepo(() => checkoutRoot(cwd, git))
    if (!(await isWorktreeRoot(path, git))) throw new Refused({ ok: false, reason: 'not-a-worktree', path }, `${path} is not a git worktree`)
    const branch = await currentBranch(path, git)
    const clean = await worktreeClean(path, git)
    const onRemote = branch ? await branchPushed(await projectRoot(path, git), branch, git) : false
    return { ok: true, path, ...(branch ? { branch } : {}), clean, onRemote, ...(await inProjectFolder(path, process.env)), ...sessionFolderOf(process.env) }
  },

  async show(args, cwd, git) {
    const { values, positionals } = parseCommandArgs(args, { from: { type: 'string' } }, 1, Infinity)
    const from = commitArg(values.from)
    const repo = await project(cwd, git)
    return readBranchStates(repo, positionals, git, from)
  },

  async ahead(args, cwd, git) {
    const { values, positionals } = parseCommandArgs(args, { from: { type: 'string' } }, 1, Infinity)
    const from = commitArg(values.from)
    const repo = await project(cwd, git)
    return readBranchesAhead(repo, positionals, git, from)
  },

  async push(args, cwd, git) {
    const { values } = parseCommandArgs(args, { branch: { type: 'string' }, base: { type: 'string' } }, 0)
    if (values.base !== undefined && !values.base.trim()) throw new UsageError('--base names a branch')
    if (values.branch !== undefined) {
      if (values.base !== undefined) throw new UsageError('--base is for this checkout\'s own push, not with --branch')
      if (!values.branch.trim()) throw new UsageError('--branch names a branch')
      const outcome = await pushBranchByName(await project(cwd, git), values.branch, git)
      if (!outcome.ok) throw new Refused(outcome, pushRefusalLine(values.branch, outcome))
      return outcome
    }
    const checkout = await inRepo(() => checkoutRoot(cwd, git))
    const outcome = await pushCheckout(checkout, git, values.base !== undefined ? { base: values.base.trim() } : {})
    if (!outcome.ok) throw new Refused(outcome, pushRefusalLine(checkout, outcome))
    return outcome
  },

  async merge(args, cwd, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const repo = await project(cwd, git)
    const outcome = await mergeBranch(repo, positionals[0]!, git, process.env[SESSION_ID_ENV]?.trim())
    if (!outcome.ok) throw new Refused(outcome, mergeRefusalLine(outcome))
    // A link named after a branch that just went is stale from this moment.
    if (outcome.deleted) await reconcileBranchLinks(repo, { git })
    return outcome
  },

  async add(args, _cwd, git) {
    const { positionals } = parseCommandArgs(args, {}, 1)
    const outcome = await addProject(sessionsHome(), process.env[SESSION_ID_ENV], projectsOf(process.env), positionals[0]!, git)
    if (!outcome.ok) throw new Refused(outcome, addRefusalLine(outcome))
    // A copy made now is made ready as the session was told to (its pushes pointed at the account's fork): before the agent works in it.
    const commands = outcome.existing ? [] : copyReadyCommands(process.env)
    return commands.length > 0 ? { ...outcome, ready: await readyCopy(outcome.copy, commands) } : outcome
  },

  async bring(args, cwd, git) {
    const { positionals, values } = parseCommandArgs(args, { merge: { type: 'boolean' } }, 1)
    const outcome = await bringBranch(await project(cwd, git), positionals[0]!, values.merge ? { merge: true } : {}, git)
    if (!outcome.ok) throw new Refused(outcome, bringRefusalLine(outcome))
    return outcome
  },

  async list(args, cwd, git) {
    const { values } = parseCommandArgs(args, { sizes: { type: 'boolean' } }, 0)
    const repo = await project(cwd, git)
    const rows = []
    for (const entry of await worktreeDirEntries(repo)) {
      const branch = await worktreeBranch(entry.path, git)
      const sizeBytes = values.sizes ? await worktreeSize(entry.path) : undefined
      const name = sessionNameOf(branch, entry.sessionId)
      rows.push({ ...entry, ...(branch ? { branch } : {}), ...(name ? { name } : {}), ...(sizeBytes === undefined ? {} : { sizeBytes }) })
    }
    return rows
  },

  async remove(args, cwd, git) {
    const { positionals, values } = parseCommandArgs(args, { discard: { type: 'boolean' }, from: { type: 'string' } }, 1)
    const from = commitArg(values.from)
    const sessionId = sessionIdArg(positionals[0]!)
    const repo = await project(cwd, git)
    const outcome = values.discard ? await discardSession(repo, sessionId, git) : await reclaimSession(repo, sessionId, git, from)
    if (!outcome.ok) throw new Refused(outcome, reclaimRefusalLine(sessionId, outcome))
    // A link named after a branch that just went with its checkout is stale from this moment.
    await reconcileBranchLinks(repo, { git })
    return outcome
  },

  async prune(args, cwd, git) {
    parseCommandArgs(args, {}, 0)
    const repo = await project(cwd, git)
    const removed: string[] = []
    const skipped: { sessionId: string; reason: string; detail: string }[] = []
    for (const { sessionId } of await worktreeDirEntries(repo)) {
      const outcome = await reclaimSession(repo, sessionId, git)
      if (outcome.ok) removed.push(sessionId)
      else skipped.push({ sessionId, reason: outcome.reason, detail: reclaimRefusalLine(sessionId, outcome) })
    }
    // Once for the whole pass: a reconcile reads every checkout that is left.
    if (removed.length) await reconcileBranchLinks(repo, { git })
    return { ok: true, removed, skipped }
  },


}

/** Why a branch was not merged, as one line for a person. */
export function mergeRefusalLine(outcome: MergeOutcome & { ok: false }): string {
  switch (outcome.reason) {
    case 'no-branch':
      return `no branch ${outcome.branch} on this computer`
    case 'no-default-branch':
      return 'the project has no main branch to merge into'
    case 'not-on-default':
      return `the project's folder is on ${outcome.current ?? 'no branch'}, not on ${outcome.into}; switch it to ${outcome.into}, then merge`
    case 'dirty':
      return `${outcome.branch} has uncommitted work; commit or delete it, then merge`
    case 'conflict':
      return `${outcome.branch} does not merge cleanly into ${outcome.into}: it conflicts in ${outcome.files.join(', ')}; nothing was changed`
    case 'merge-failed':
      return `${outcome.branch} could not be merged into ${outcome.into}: ${outcome.detail}`
    case 'folder-busy':
      return `${outcome.sessions.length === 1 ? 'a session is' : `${outcome.sessions.length} sessions are`} working in the project's folder; merge ${outcome.branch} once ${outcome.sessions.length === 1 ? 'it ends' : 'they end'}`
  }
}

/** Why a copy's branch was not brought to its folder, as one line for a person. */
export function bringRefusalLine(outcome: BringOutcome & { ok: false }): string {
  switch (outcome.reason) {
    case 'not-a-copy':
      return 'this is no session copy of a repo: it names no folder it was copied from'
    case 'no-branch':
      return `no branch ${outcome.branch} here`
    case 'checked-out':
      return `${outcome.folder} is on ${outcome.branch}; switch it to another branch, then bring the work`
    case 'diverged':
      return `${outcome.folder} has a branch ${outcome.branch} with commits this copy does not have; nothing was changed`
    case 'fetch-failed':
      return `${outcome.branch} could not be added to ${outcome.folder}: ${outcome.detail}`
    case 'not-on-default':
      return `${outcome.folder} is on ${outcome.current ?? 'no branch'}, not on ${outcome.into}; switch it to ${outcome.into}, then merge`
    default:
      return mergeRefusalLine(outcome)
  }
}

/** Why a branch was not pushed, as one line for a person. */
export function pushRefusalLine(subject: string, outcome: PushOutcome & { ok: false }, ghConfigDir: string | undefined = process.env['GH_CONFIG_DIR']): string {
  switch (outcome.reason) {
    case 'not-a-worktree':
      return `${subject} is not a git worktree`
    case 'no-branch':
      return outcome.branch !== undefined ? `no branch ${outcome.branch}, here or on origin` : `${subject} is on no branch`
    case 'dirty':
      return `${outcome.branch} has uncommitted work; commit or delete it, then push`
    case 'conflict':
    case 'merge-failed':
      return latestRefusalLine(outcome.branch, outcome)
    case 'push-failed':
      // GitHub's refusal of a push that changes workflow files, as a token without that scope makes it: said so, with the one command that adds it.
      // Pushed to a fork left behind the project for want of that scope: the commits it lacks are the project's, not the branch's own.
      if (WORKFLOW_SCOPE.test(outcome.detail ?? '')) return `${outcome.branch} could not be pushed: ${outcome.forkBehind !== undefined ? forkBehindLine(outcome.forkBehind, ghConfigDir) : workflowScopeLine(ghConfigDir)}`
      return `${outcome.branch} could not be pushed: ${outcome.detail ?? 'the push did not land'}`
  }
}

/** A push GitHub refused for a token without the `workflow` scope, which a push changing `.github/workflows` needs. */
const WORKFLOW_SCOPE = /without `?workflow`? scope/i

/**
 * What such a push says: why, and the one command that adds the scope, as the account in
 * `ghConfigDir` when known, its token kept in that folder as OpenAgent's sign-in keeps it.
 */
function workflowScopeLine(ghConfigDir: string | undefined): string {
  return `GitHub refused it: the account's token lacks the \`workflow\` scope, which a push that changes files under .github/workflows needs. Add it once with: ${workflowScopeCommand(ghConfigDir)}`
}

/**
 * Why a fork stays behind its project, and a push to it is refused for the `workflow` scope: the
 * project changed files under .github/workflows since the fork was last brought up, and bringing it
 * up needs that scope; with the two ways out.
 */
export function forkBehindLine(fork: string, ghConfigDir: string | undefined): string {
  return `GitHub refused it: the fork ${fork} is behind the project, which changed files under .github/workflows since, and bringing the fork up to it needs the \`workflow\` scope, which the account's token lacks. Add the scope once with: ${workflowScopeCommand(ghConfigDir)}, or press Sync fork on https://github.com/${fork}; then push again`
}

/** The command that adds the `workflow` scope to the account in `ghConfigDir`, else to gh's own. */
function workflowScopeCommand(ghConfigDir: string | undefined): string {
  return ghConfigDir ? `GH_CONFIG_DIR=${ghConfigDir} gh auth refresh -h github.com -s workflow --insecure-storage` : 'gh auth refresh -h github.com -s workflow'
}

const NAME_REFUSALS: Record<NameBranchRefusal, (name: string, checkout: string) => string> = {
  'invalid-name': name => `${name} is not a session name: use [a-z0-9-]+`,
  'not-a-worktree': (_, checkout) => `${checkout} is not a git worktree`,
  'no-branch': (_, checkout) => `${checkout} is on no branch`,
  'not-an-agent-branch': (_, checkout) => `${checkout} is not on an agent branch; only agent-* branches are renamed`,
}

/** `--from`, when given: a commit, so never blank. */
function commitArg(from: string | undefined): string | undefined {
  if (from !== undefined && !from.trim()) throw new UsageError('--from names a commit')
  return from
}

/** A session id is path-safe, or the command has nothing to name a checkout with. */
function sessionIdArg(sessionId: string): string {
  if (!isSafeSessionId(sessionId)) throw new Refused({ ok: false, reason: 'invalid-id', sessionId }, `${sessionId} is not a session id`)
  return sessionId
}

/** The project the working directory belongs to. */
async function project(cwd: string, git: GitRunner): Promise<string> {
  return inRepo(() => projectRoot(cwd, git))
}
