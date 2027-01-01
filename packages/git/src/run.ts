import { execFile } from 'node:child_process'
import { keptGit, refFiles } from './git-kept.js'

/** Runs `git` in `cwd`, resolving its stdout; rejects on a non-zero exit. {@link nodeGitRunner} is the one OpenAgent runs with. */
export type GitRunner = (args: string[], cwd: string) => Promise<string>

/**
 * Running git: one `execFile`-backed runner with a per-subcommand timeout, and the two readings
 * of a failed invocation every caller wants — was it a timeout kill, and which line is worth
 * showing. Beside them, the few facts and questions about a repository more than one caller asks.
 */

/**
 * A local read: the index, a ref, or objects already on disk. Kept at the budget that used to
 * cover everything, so a hung read still fails fast instead of holding the caller longer (#997).
 */
export const GIT_READ_TIMEOUT_MS = 10_000

/** A local mutation. Bounded by disk, but an index write on a large repo outlives a read. */
export const GIT_WRITE_TIMEOUT_MS = 30_000

/**
 * The network, or a whole checkout. `git worktree add` writes every tracked file and `git fetch`
 * downloads a packfile; on a large repo both routinely pass 10s, which is what #997 is about.
 */
export const GIT_SLOW_TIMEOUT_MS = 120_000

/**
 * A push: the network, and first the hook the repository runs before one (`pre-push`, which often
 * runs its tests). Stopped in it, work that was ready never left the computer, at each try again.
 */
export const GIT_PUSH_TIMEOUT_MS = 10 * 60_000

/** Subcommands that only read. Everything unlisted is treated as a mutation. */
const GIT_READ_OPS = new Set([
  'branch',
  'cat-file',
  'diff',
  'for-each-ref',
  'log',
  'ls-files',
  'merge-base',
  'remote',
  'rev-list',
  'rev-parse',
  'show',
  'show-ref',
  'status',
  'symbolic-ref',
])

/**
 * Subcommands bounded by the network rather than by this computer; and `merge`, by the hook the repository runs after one
 * (`post-merge`, which often installs its packages): stopped in it, a merge that was done read as one that failed.
 */
const GIT_SLOW_OPS = new Set(['clone', 'fetch', 'merge', 'pull', 'ls-remote'])

/** `git branch` flags that only list or query; any other `branch` invocation writes a ref. */
const GIT_BRANCH_READ_FLAGS = new Set(['--list', '-l', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--show-current', '-r', '--remotes', '-a', '--all', '-v', '-vv', '--verbose'])

/** Global options whose value is the next word, so that word is not the subcommand. */
const GIT_GLOBAL_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'])

/**
 * The subcommand and its own words, with the leading global options dropped. A bare flag filter
 * would read `git -C /repo push` as the subcommand `/repo`, costing `push` its slow budget.
 */
function gitWords(args: string[]): string[] {
  return gitCommand(args).filter(arg => !arg.startsWith('-'))
}

/** The subcommand and everything after it: the invocation with the leading global options dropped. */
function gitCommand(args: string[]): string[] {
  let i = 0
  while (i < args.length) {
    const arg = args[i] ?? ''
    if (!arg.startsWith('-')) break
    // The `--opt=value` form carries its value inline; the separate form eats the next word.
    i += GIT_GLOBAL_VALUE_OPTIONS.has(arg) ? 2 : 1
  }
  return args.slice(i)
}

/**
 * The timeout for one git invocation, chosen by subcommand (#997). One flat 10s budget once
 * covered every call site, so the slowest two ran under what is really a read's budget: a
 * SIGTERM'd `worktree add` drops an agent into the user's main checkout, a SIGTERM'd `push` may
 * have half-landed.
 */
export function gitTimeoutMs(args: string[]): number {
  const words = gitWords(args)
  const op = words[0] ?? ''
  if (op === 'push') return GIT_PUSH_TIMEOUT_MS
  if (GIT_SLOW_OPS.has(op)) return GIT_SLOW_TIMEOUT_MS
  if (op === 'worktree') {
    // `add` writes a checkout and `remove` deletes one, its installed packages too: stopped part way, it leaves a folder git no longer knows. `list` is a read.
    if (words[1] === 'add' || words[1] === 'remove') return GIT_SLOW_TIMEOUT_MS
    return words[1] === 'list' ? GIT_READ_TIMEOUT_MS : GIT_WRITE_TIMEOUT_MS
  }
  if (op === 'branch') {
    // A bare `branch` or one carrying a listing flag reads; `-D`, `-m`, or `branch <new> [start]` writes a ref.
    // The subcommand's own flags: a global option ahead of it (`-C <repo>`) is not one of them.
    const flags = gitCommand(args).filter(arg => arg.startsWith('-'))
    const reads = words.length === 1 || flags.some(flag => GIT_BRANCH_READ_FLAGS.has(flag))
    return reads && !flags.some(flag => !GIT_BRANCH_READ_FLAGS.has(flag) && !flag.startsWith('--format')) ? GIT_READ_TIMEOUT_MS : GIT_WRITE_TIMEOUT_MS
  }
  return GIT_READ_OPS.has(op) ? GIT_READ_TIMEOUT_MS : GIT_WRITE_TIMEOUT_MS
}

/**
 * A git killed for outrunning its timeout, as opposed to one git itself rejected (#997).
 *
 * `execFile` SIGTERMs on timeout, and a killed `git push` usually writes nothing to stderr, so
 * without this the failure surfaces as a bare "Command failed: git push ..." that reads like a
 * rejected push. The `timedOut` brand is what a caller across a package boundary checks.
 */
export class GitTimeoutError extends Error {
  readonly timedOut = true
  constructor(
    readonly args: string[],
    readonly timeoutMs: number,
  ) {
    super(`git ${args.join(' ')} timed out after ${timeoutMs}ms`)
    this.name = 'GitTimeoutError'
  }
}

/** True when a {@link GitRunner} rejection is a timeout kill rather than a non-zero exit. */
export function isGitTimeout(err: unknown): err is GitTimeoutError {
  return err instanceof Error && (err as { timedOut?: unknown }).timedOut === true
}

/**
 * A {@link GitRunner} backed by `execFile('git', ...)`. Rejects on any git error, and with a
 * {@link GitTimeoutError} when the operation outran its {@link gitTimeoutMs} budget.
 *
 * The buffer is raised well past the default because a repo crawl (`git ls-files`) prints a
 * line per file, and a large checkout overruns it.
 *
 * `env` is added to the process's own environment for each call: an account's, for a talk with a
 * remote as that account.
 *
 * No call takes a lock it can do without (`GIT_OPTIONAL_LOCKS=0`): a `git status` refreshes the
 * index, and writes it back under `index.lock` when it can. The dashboard asks a checkout's status
 * every few seconds, and a `git add` or `git commit` there, the agent's or the person's, then
 * failed on "index.lock: File exists".
 *
 * What a call answers does not depend on the person's own git settings ({@link SAME_FOR_ALL}).
 */
export function nodeGitRunner(env?: Record<string, string>): GitRunner {
  // One runner for every caller with no env of its own: what git answered it is kept for all (`keptGit`).
  if (!env) return (plainGit ??= gitWith(undefined))
  return gitWith(env)
}

let plainGit: GitRunner | undefined

/** What a git call of OpenAgent's sessions with: no lock it can do without, so none is in the way of a git command of the agent's or the person's; and its words in English, the ones read here (`fatal:`), whatever language the computer is in. */
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', LANGUAGE: 'C' } as const

/**
 * The settings a person can change in their own git that would change what OpenAgent reads, back at
 * what it reads by. With `status.showUntrackedFiles=no`, a checkout whose only work is new files read
 * as clean, and a clean copy is one OpenAgent removes. With `core.quotePath`, on by default, git
 * writes `café.txt` as `"caf\\303\\251.txt"`, which names no file. With `push.default=nothing`, git
 * does not say where a branch is pushed to, and one pushed to a fork read as never pushed. With
 * `clone.defaultRemoteName`, a clone has no `origin`, the name OpenAgent asks for.
 */
const SAME_FOR_ALL = ['-c', 'status.showUntrackedFiles=normal', '-c', 'core.quotePath=false', '-c', 'push.default=simple', '-c', 'clone.defaultRemoteName=origin'] as const

function gitWith(env: Record<string, string> | undefined): GitRunner {
  return async (args, cwd) => {
    const timeoutMs = gitTimeoutMs(args)
    return new Promise<string>((resolvePromise, rejectPromise) => {
      execFile('git', [...SAME_FOR_ALL, ...args], { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...GIT_ENV, ...env } }, (err, stdout) => {
        if (!err) return resolvePromise(String(stdout))
        // execFile kills on both timeout and a maxBuffer overrun; only the latter carries ENOBUFS.
        const killed = (err as { killed?: boolean }).killed === true
        if (killed && (err as { code?: unknown }).code !== 'ENOBUFS') {
          return rejectPromise(new GitTimeoutError(args, timeoutMs))
        }
        // Its message has what git said (stderr); what a hook printed is in what it printed.
        rejectPromise(Object.assign(err, { stdout: String(stdout) }))
      })
    })
  }
}

/**
 * The bytes of the file `spec` names in git (`<commit>:<path>`), whole: an image, which a
 * {@link GitRunner}'s text would spoil. Rejects as a runner does, for a spec that names no file.
 */
export function gitBlob(spec: string, cwd: string): Promise<Buffer> {
  const args = ['cat-file', 'blob', spec]
  const timeoutMs = gitTimeoutMs(args)
  return new Promise<Buffer>((resolvePromise, rejectPromise) => {
    execFile('git', args, { cwd, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => {
      if (!err) return resolvePromise(stdout)
      const killed = (err as { killed?: boolean }).killed === true
      rejectPromise(killed && (err as { code?: unknown }).code !== 'ENOBUFS' ? new GitTimeoutError(args, timeoutMs) : err)
    })
  })
}

/** git's well-known empty tree, there in every repository without being written first: a commit of it holds no file. */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/**
 * OpenAgent's own name or email for each of git's `user.name` and `user.email` that `cwd` has none
 * for: a commit OpenAgent makes on a git never given them still has an author.
 */
export async function missingIdentity(cwd: string, git: GitRunner = nodeGitRunner()): Promise<Array<[key: string, value: string]>> {
  const missing: Array<[string, string]> = []
  for (const [key, value] of [['user.name', 'OpenAgent'], ['user.email', 'openagent@localhost']] as const) {
    if (!(await git(['config', '--get', key], cwd).then(out => out.trim() !== '', () => false))) missing.push([key, value])
  }
  return missing
}

/**
 * Whether `cwd` sits inside a git working tree (#997). Lets a caller tell "this project cannot
 * host a worktree at all" from "git was there and the operation failed", which are the same
 * rejection out of `git worktree add` but call for opposite handling.
 *
 * Forgiving in one direction only: an unreadable / missing git reads as "no repo", which is the
 * conservative answer for the caller that treats a repo's failure as fatal.
 */
export async function isGitRepo(cwd: string, git: GitRunner = nodeGitRunner()): Promise<boolean> {
  return git(['rev-parse', '--is-inside-work-tree'], cwd)
    .then(out => out.trim() === 'true')
    .catch(() => false)
}

/**
 * Origin's default branch, as this clone's remote-tracking ref (`origin/main`): what origin's HEAD
 * points at, else `origin/main` or `origin/master`, whichever the clone has. Where every new agent
 * branch starts. Read locally, never fetched; undefined for a clone with none (no remote).
 */
export async function originDefaultBranch(repo: string, git: GitRunner = nodeGitRunner()): Promise<string | undefined> {
  // Read again only once the refs it is read from changed (`keptGit`): every list of what waits asks it of every project.
  const head = await keptGit(git, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], repo, folders => refFiles(folders.common, 'refs/remotes/origin/HEAD')).then(out => out.trim(), () => '')
  if (head) return head
  for (const ref of ['origin/main', 'origin/master']) {
    if (await keptGit(git, ['rev-parse', '--verify', '--quiet', `refs/remotes/${ref}`], repo, folders => refFiles(folders.common, `refs/remotes/${ref}`)).then(out => out.trim() !== '', () => false)) return ref
  }
  return undefined
}

/** The root of the checkout `cwd` is in — an agent's own, from anywhere under it. Rejects outside a repo. */
export async function checkoutRoot(cwd: string, git: GitRunner = nodeGitRunner()): Promise<string> {
  // A checkout's own top folder, kept while its `.git` stays (`keptGit`): every list of what waits asks it of each project.
  return (await keptGit(git, ['rev-parse', '--show-toplevel'], cwd, () => [])).trim()
}

/** The message of a caught value, which may be anything thrown: a failed git invocation's, or any other. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * The line of a failed git invocation worth showing: git's own `fatal:` / `error:` / `remote:`
 * line when there is one, else the last lines printed (a hook's, which says why it stopped git), else a placeholder. One that ends in a colon ("… would
 * be overwritten by merge:") goes on with the files git names under it, each on an indented line: the first five.
 */
export function gitReason(err: unknown): string {
  const said = errorMessage(err).split('\n').filter(line => line.trim())
  // execFile's own first line, the command: only worth showing when git printed nothing.
  const lines = said.length > 1 && said[0]!.startsWith('Command failed:') ? said.slice(1) : said
  const at = lines.findIndex(line => /^\s*(fatal|error|remote):/i.test(line))
  // "Not committing merge; use 'git commit'": whoever asked undoes the merge.
  if (at === -1) return lines.filter(line => !line.startsWith('Not committing merge')).slice(-3).map(line => line.trim()).join(' · ') || 'git failed'
  const reason = lines[at]?.trim() ?? 'git failed'
  if (!reason.endsWith(':')) return reason
  const rest = lines.slice(at + 1)
  const end = rest.findIndex(line => !line.startsWith('\t'))
  const files = rest.slice(0, end === -1 ? undefined : end).map(line => line.trim())
  return `${reason} ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}`.trim()
}
