import { nodeGitRunner } from './git.js'
import { gitFoldersOf, keptGit, refFiles, remoteNames, repositoryStamp, type GitRunner } from '@openagt/hooks'
import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { agentIdFromWorktreeDir, sessionNameOf } from './branch-names.js'
import { checkoutsByBranch, repoHasRemote } from './worktree.js'
import { copiedFrom } from './session-folder.js'

/**
 * What a branch holds and where it stands (#1774): the caller's read of a finished agent's
 * work, for the run page's handoff and the "never pushed" queue. Git facts only, read from the
 * project's repository, so the answer is the same whether or not the agent's checkout still
 * exists: the commits the branch has beyond the project's default branch, the files they
 * changed, whether the remote has the tip, whether the default branch already contains it, and
 * the uncommitted paths of the checkout that is on the branch, when one is. The pull request is
 * the caller's own question, asked of the git host, never here.
 *
 * A caller that knows the commit a branch was made at names it (`from`), and the commits and the
 * files are measured so that they are the branch's own ({@link measuredFrom}): from that commit
 * for a branch made from another branch, which holds, beyond the default branch, that branch's
 * work as well as its own, and for a branch the default branch already contains, which holds
 * nothing beyond it and still did its work. A full commit id asked in place of a branch is read as
 * a branch whose tip it is: what a branch held, for a caller that kept its last commit after the
 * branch went.
 *
 * Forgiving throughout: a branch that is gone answers `exists: false` with empty lists, a
 * project without a remote answers `hasRemote: false`, and a git read that fails reads as empty.
 */

/** One commit a branch holds beyond the base. */
export interface BranchCommit {
  sha: string
  subject: string
}

/** One file a branch changed against the base. */
export interface BranchFile {
  path: string
  insertions: number
  deletions: number
  /** A binary file, where line counts mean nothing. */
  binary: boolean
}

export interface BranchState {
  branch: string
  /** The name the agent gave its work: the branch minus this package's prefix. Absent for a branch the package did not mint, and for a checkout still on the branch it was created on. */
  name?: string
  /** The branch exists in the repository. Gone: every list below is empty. */
  exists: boolean
  /** What it is measured against: the commit the caller named or the default branch (the remote's, else a local `main` or `master`), whichever tells the branch's own work. Absent when none was found. */
  base?: string
  /** The branch's own commits beyond the base, newest first. */
  commits: BranchCommit[]
  /** What it changed since it left the base. */
  files: BranchFile[]
  /** The repository has a remote. */
  hasRemote: boolean
  /** A remote has the branch at this same tip: `origin`, or the one the branch pushes to. */
  pushed: boolean
  /** The base already contains the branch. */
  merged: boolean
  /** The uncommitted paths of the checkout under `.branches/` that is on this branch; absent when no checkout is. */
  pendingFiles?: string[]
  /**
   * A session's copy of a repo with no remote: the folder it was copied from, where its work goes
   * back to, and whether that folder has a branch of this name. Absent for any other repository.
   */
  copiedFrom?: { path: string; hasBranch: boolean }
}

/** A subject can hold anything, so the fields are unit-separated rather than space-split. */
const SEP = String.fromCharCode(31)

/**
 * The state of each branch named, in that order. One read of the checkouts serves them all.
 * `from` is the commit they were made at, when the caller knows it; one this machine does not
 * have is no base, and the default branch is.
 *
 * A run's page asks its branch for two of its parts a moment apart (its handoff, its pull
 * request), and each read starts a dozen gits, every one of which holds the daemon while it
 * forks. So an answer stands while the repository's refs, HEAD, index and config stay as they are
 * (`repositoryStamp`), and its checkouts with what each has out ({@link checkoutsStamp}): a commit,
 * a push or a merge writes a ref, and is read at once. What no
 * stamp sees is at most {@link KEPT_MS} old: the uncommitted files of a checkout a branch is out
 * in, and what an address a branch pushes to answered. A session that ended has no checkout, and
 * a switch to it starts no git while nothing moved. A copy with no remote is read each time: what
 * it says of the folder it was copied from is that folder's.
 */
export async function readBranchStates(repo: string, branches: readonly string[], git: GitRunner = nodeGitRunner(), from?: string): Promise<BranchState[]> {
  const [refs, hasRemote] = await Promise.all([repositoryStamp(repo), repoHasRemote(repo, git)])
  if (refs === undefined || !hasRemote) return readNow(repo, branches, git, from, { beyondStamp: false })
  const stamp = `${refs}\n${await checkoutsStamp(repo)}`
  let answers = kept.get(git)
  if (!answers) kept.set(git, (answers = new Map()))
  const now = Date.now()
  // An answer of this repository as it stood before, and one past its time, is no answer.
  for (const [key, known] of answers) if (known.repo === repo ? known.stamp !== stamp : known.until !== undefined && now >= known.until) answers.delete(key)
  const key = JSON.stringify([repo, branches, from ?? null])
  const known = answers.get(key)
  if (known && (known.until === undefined || now < known.until)) return known.answer
  const read = { beyondStamp: false }
  const answer = readNow(repo, branches, git, from, read)
  const entry: KeptStates = { repo, stamp, until: now + KEPT_MS, answer }
  answers.set(key, entry)
  answer.then(
    () => {
      if (!read.beyondStamp) delete entry.until
    },
    () => {
      if (answers.get(key) === entry) answers.delete(key)
    },
  )
  return answer
}

/**
 * The repository's checkouts as they stand: which there are, and the branch each has out (its
 * `HEAD`). Not what a checkout's index or files hold: an agent at work writes those all the time.
 */
async function checkoutsStamp(repo: string): Promise<string> {
  const folders = await gitFoldersOf(repo)
  if (!folders) return ''
  const dir = join(folders.common, 'worktrees')
  const names = await readdir(dir).catch((): string[] => [])
  return stampOf([dir, ...names.sort().map(name => join(dir, name, 'HEAD'))])
}

/**
 * The checkout at `path` as it stands by itself: its HEAD, its index, and the log of where its HEAD
 * was, which a commit made in it adds to. Not the refs, which it shares with the repository's other
 * checkouts (`repositoryStamp`), nor a file changed and not yet staged. None for a folder with no
 * `.git` of its own.
 */
export async function checkoutStamp(path: string): Promise<string | undefined> {
  const folders = await gitFoldersOf(path)
  return folders && stampOf([join(path, '.git'), join(folders.own, 'HEAD'), join(folders.own, 'index'), join(folders.own, 'logs', 'HEAD')])
}

/** Each file or folder as it was last written; a missing one as missing. */
async function stampOf(files: readonly string[]): Promise<string> {
  return (await Promise.all(files.map(file => stat(file).then(found => `${file} ${found.ino} ${found.mtimeMs}`, () => `${file} -`)))).join('\n')
}

/** How long a read of branches that read what no stamp sees answers the same read again, at most. */
const KEPT_MS = 2_000

/** A read of branches kept: the repository as it stood, and until when it answers, while it read what no stamp sees. */
interface KeptStates {
  repo: string
  stamp: string
  until?: number
  answer: Promise<BranchState[]>
}

/** The reads of branches kept, per runner (a test's own is never answered with another's), by what they ask. */
const kept = new WeakMap<GitRunner, Map<string, KeptStates>>()

async function readNow(repo: string, branches: readonly string[], git: GitRunner, from: string | undefined, read: Reads['read']): Promise<BranchState[]> {
  const ask = soft(git, repo)
  const [hasRemote, base, checkouts, start] = await Promise.all([repoHasRemote(repo, git), detectBase(git, repo), checkoutsByBranch(repo, git), from !== undefined ? commitOf(ask, from) : undefined])
  // Only a copy with nowhere to push has its folder to answer for: one with a remote goes back by a pull request.
  const folder = hasRemote ? undefined : await copiedFrom(repo, git)
  const states: BranchState[] = []
  for (const branch of branches) {
    const state = await readOne(repo, branch, { git, ask, hasRemote, base, from: start, checkouts, read })
    if (folder === undefined || !state.exists) states.push(state)
    else states.push({ ...state, copiedFrom: { path: folder, hasBranch: (await commitOf(soft(git, folder), `refs/heads/${branch}`)) !== undefined } })
  }
  return states
}

interface Reads {
  git: GitRunner
  ask: (args: string[]) => Promise<string>
  hasRemote: boolean
  /** The project's default branch. */
  base: string | undefined
  /** The commit the caller says the branches started from, when this machine has it. */
  from: string | undefined
  checkouts: Map<string, string>
  /** Whether the read took in what the repository's stamp does not see: a checkout's uncommitted files, an address's answer. */
  read: { beyondStamp: boolean }
}

/** A full commit id: what a caller asks in place of a branch that is gone. */
const COMMIT_ID = /^[0-9a-f]{40}$/

/** The commit `rev` names, when this machine has it. */
export async function commitOf(ask: (args: string[]) => Promise<string>, rev: string): Promise<string | undefined> {
  return (await ask(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])).trim() || undefined
}

async function readOne(repo: string, branch: string, reads: Reads): Promise<BranchState> {
  const { ask, hasRemote, base } = reads
  const tip = (await commitOf(ask, `refs/heads/${branch}`)) ?? (COMMIT_ID.test(branch) ? await commitOf(ask, branch) : undefined)
  // Whether it is merged is always the default branch's answer; what its own commits and files
  // are measured from is decided below, once the tip is known.
  const checkout = reads.checkouts.get(branch)
  if (checkout) reads.read.beyondStamp = true
  const pending = checkout ? await pendingFiles(reads.git, checkout) : {}
  const name = sessionNameOf(branch, checkout ? agentIdFromWorktreeDir(basename(checkout)) : undefined)
  const named = name ? { name } : {}
  if (!tip) return { branch, ...named, exists: false, commits: [], files: [], hasRemote, pushed: false, merged: false, ...pending }
  const from = await measuredFrom(ask, tip, reads.from, base)
  // `base..branch` is the branch's own commits; `base...branch` is the change since it left the
  // base, whatever the base did since. Each spelling answers its own question.
  const [commitsOut, numstatOut, pushed, mergedOut] = await Promise.all([
    from ? ask(['log', '--format=%H%x1f%s', `${from}..${tip}`]) : Promise.resolve(''),
    from ? ask(['diff', '--numstat', `${from}...${tip}`]) : Promise.resolve(''),
    hasRemote ? remoteHasTip(repo, reads.git, branch, tip, reads.read) : Promise.resolve(false),
    base ? ask(['branch', '--list', '--merged', base, branch]) : Promise.resolve(''),
  ])
  return {
    branch,
    ...named,
    exists: true,
    ...(from ? { base: from } : {}),
    commits: parseCommits(commitsOut),
    files: parseNumstat(numstatOut),
    hasRemote,
    pushed,
    merged: mergedOut.trim().length > 0,
    ...pending,
  }
}

/**
 * Whether a remote has the branch at its tip: origin's branch of its name, or the one the branch
 * itself pushes to (`%(push)`), on another remote of the repository: an agent that cannot write to
 * the project adds its fork and pushes there (`git push -u fork`), and origin never hears of it.
 *
 * A branch that pushes to an address rather than to a remote of the repository keeps no copy of
 * it here: a contributor's pull request checked out with `gh pr checkout` pushes to their fork's
 * branch by its URL. That address is asked, as no one (none of the person's logins: a public
 * repository answers anyone), for a moment at most; one that does not answer has not got it. Its
 * answer is kept a while ({@link addressTip}): the page reads the branch every few seconds.
 */
async function remoteHasTip(repo: string, git: GitRunner, branch: string, tip: string, read: Reads['read']): Promise<boolean> {
  const ask = soft(git, repo)
  if ((await commitOf(ask, `refs/remotes/origin/${branch}`)) === tip) return true
  const [push = '', to = ''] = (await ask(['for-each-ref', `--format=%(push)${SEP}%(push:remotename)`, `refs/heads/${branch}`])).trim().split(SEP)
  if (push !== '') return (await commitOf(ask, push)) === tip
  if (to === '' || (await remoteNames(repo, git)).includes(to)) return false
  const merge = (await ask(['config', '--get', `branch.${branch}.merge`])).trim()
  if (merge === '') return false
  read.beyondStamp = true
  return (await addressTip(git, repo, to, merge, tip)) === tip
}

/** How long the address a branch pushes to is waited for: past this, it has not got the tip. */
const ADDRESS_WAIT_MS = 5_000

/**
 * How long what an address answered is taken as its answer: the page reads a session's branch every
 * few seconds, and each ask goes over the network, up to {@link ADDRESS_WAIT_MS}. The branch's own
 * new commit is asked at once (the tip is in the key); a push from elsewhere is seen this late.
 */
const ADDRESS_KEPT_MS = 30_000

/** What the addresses answered lately, per runner (a test's own is never answered with another's), by repository, address, ref and the tip asked about. */
const addressAnswers = new WeakMap<GitRunner, Map<string, { at: number; tip: Promise<string | undefined> }>>()

/** When this machine last pushed: an answer kept from before it is no answer. */
let pushedAt = -Infinity

/**
 * Forget what every address answered: a push from this machine just changed what one of them may
 * have, and the next read asks again. Every one, since a push goes from a session's checkout and
 * its branch is read from the project's folder; pushes are few, and an ask is one `ls-remote`.
 */
export function forgetAddressTips(): void {
  pushedAt = Date.now()
}

/**
 * The commit the repository at `url` has for `ref`, asked with no login and no prompt; none where it
 * did not answer in time. Kept for {@link ADDRESS_KEPT_MS} per repository, address, ref and the
 * branch's tip, unless this machine pushed since ({@link forgetAddressTips}); asks made while one is going share it.
 */
async function addressTip(git: GitRunner, repo: string, url: string, ref: string, branchTip: string): Promise<string | undefined> {
  let answers = addressAnswers.get(git)
  if (!answers) addressAnswers.set(git, (answers = new Map()))
  const now = Date.now()
  for (const [key, known] of answers) if (now - known.at >= ADDRESS_KEPT_MS) answers.delete(key)
  const key = JSON.stringify([repo, url, ref, branchTip])
  const known = answers.get(key)
  if (known && known.at > pushedAt) return known.tip
  const tip = askAddress(git, repo, url, ref)
  answers.set(key, { at: now, tip })
  return tip
}

/** Ask the repository at `url` for `ref`, for {@link ADDRESS_WAIT_MS} at most. */
async function askAddress(git: GitRunner, repo: string, url: string, ref: string): Promise<string | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), ADDRESS_WAIT_MS)
    timer.unref()
  })
  const asked = git(['-c', 'credential.helper=', '-c', 'core.askPass=true', 'ls-remote', url, ref], repo).then(
    out => out.split('\n').find(line => line.endsWith(`\t${ref}`))?.split('\t')[0],
    () => undefined,
  )
  const tip = await Promise.race([asked, late])
  clearTimeout(timer)
  return tip
}

/**
 * What a branch's own commits and files are measured from. With no commit named, the default
 * branch. With one, the default branch still, while the branch left it at or after that commit
 * and is not in it yet: what the branch took in from the default branch since, by a merge or a
 * rebase, is then not counted as its own. The named commit otherwise: for a branch the default
 * branch already contains, where nothing would be left to count, and for a branch that left the
 * default branch before that commit, which is one made from another branch.
 */
async function measuredFrom(ask: (args: string[]) => Promise<string>, tip: string, from: string | undefined, base: string | undefined): Promise<string | undefined> {
  if (!from || !base) return from ?? base
  const forkBase = (await ask(['merge-base', base, tip])).trim()
  if (!forkBase || forkBase === tip) return from
  const forkFrom = (await ask(['merge-base', from, tip])).trim()
  return forkFrom && (await ask(['merge-base', forkFrom, forkBase])).trim() === forkFrom ? base : from
}

/** `git` that resolves to '' instead of rejecting, for reads where "no answer" is a fine answer. */
export function soft(git: GitRunner, cwd: string): (args: string[]) => Promise<string> {
  return args => git(args, cwd).catch(() => '')
}

/**
 * The project's default branch: what the remote points HEAD at, else the first local conventional
 * one. Read again only once the refs it is read from changed (`keptGit`): a run's page reads its
 * branch for two of its parts at once.
 */
export async function detectBase(git: GitRunner, repo: string): Promise<string | undefined> {
  const kept = (args: string[], ref: string): Promise<string> => keptGit(git, args, repo, folders => refFiles(folders.common, ref)).then(out => out.trim(), () => '')
  const head = await kept(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], 'refs/remotes/origin/HEAD')
  if (head) return head
  for (const name of ['main', 'master']) {
    if (await kept(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], `refs/heads/${name}`)) return name
  }
  return undefined
}

/** The uncommitted paths of a checkout, as a spreadable field; absent when git could not answer. */
async function pendingFiles(git: GitRunner, checkout: string): Promise<{ pendingFiles?: string[] }> {
  const status = await git(['status', '--porcelain'], checkout).catch(() => undefined)
  return status === undefined ? {} : { pendingFiles: parsePorcelain(status) }
}

/** Parse `git log --format=%H%x1f%s`. */
export function parseCommits(out: string): BranchCommit[] {
  return out
    .split('\n')
    .filter(line => line.includes(SEP))
    .map(line => {
      const [sha = '', subject = ''] = line.split(SEP)
      return { sha, subject }
    })
}

/** Parse `git diff --numstat`: `<added>\t<removed>\t<path>`, `-` for a binary file. */
export function parseNumstat(out: string): BranchFile[] {
  const files: BranchFile[] = []
  for (const line of out.split('\n')) {
    const [added, removed, ...rest] = line.split('\t')
    const path = rest.join('\t')
    if (!path || added === undefined || removed === undefined) continue
    const binary = added === '-' || removed === '-'
    files.push({ path, insertions: binary ? 0 : Number(added) || 0, deletions: binary ? 0 : Number(removed) || 0, binary })
  }
  return files
}

/** The paths of `git status --porcelain`: a rename reads as its new path, a quoted path unquoted. */
export function parsePorcelain(out: string): string[] {
  const paths: string[] = []
  for (const line of out.split('\n')) {
    if (line.length < 4) continue
    let path = line.slice(3)
    const arrow = path.indexOf(' -> ')
    if (arrow !== -1) path = path.slice(arrow + 4)
    if (path.length >= 2 && path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1)
    if (path) paths.push(path)
  }
  return paths
}
