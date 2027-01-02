import { stripVTControlCharacters } from 'node:util'
import type { PullRequestCheck, PullRequestCheckState } from '@openagt/sessions'
import { nodeGhRunner, type GhRunner } from './gh.js'
import { REQUESTS_LIMIT } from './requests.js'

/**
 * The checks of a repository's open pull requests, every one's in one read: what the mark beside a
 * request's number fills, passes or fails by. And the words a red check is told to a session in, the
 * same from github-auto-reply's `/reply` as from the press that asks the agent to fix it, with a
 * failed GitHub Actions job's log.
 */

/** The gh command line of the one read: every open request's checks, with the head commit they are of and its branch, and whether it conflicts with the branch it goes into, of the working directory's repository or of `repo` (`owner/name`). */
export function checksArgs(repo?: string): string[] {
  return ['pr', 'list', ...(repo ? ['--repo', repo] : []), '--state', 'open', '--limit', String(REQUESTS_LIMIT), '--json', 'url,headRefName,headRefOid,baseRefName,mergeable,statusCheckRollup']
}

/** One open request's checks, as the read answers them: the checks of its head commit (`head`), from its branch, and the branch it goes into when it conflicts with it (`conflictsWith`). */
export interface RequestChecks {
  url: string
  head?: string
  branch?: string
  checks: PullRequestCheck[]
  conflictsWith?: string
}

/** A check as gh prints it: a check run (GitHub Actions, an app) or a classic commit status. */
interface GhCheck {
  __typename?: unknown
  name?: unknown
  workflowName?: unknown
  status?: unknown
  conclusion?: unknown
  startedAt?: unknown
  completedAt?: unknown
  detailsUrl?: unknown
  context?: unknown
  state?: unknown
  targetUrl?: unknown
}

/** A conclusion that ended green, as GitHub's merge box counts it. */
const PASSED = new Set(['SUCCESS'])
const SKIPPED = new Set(['SKIPPED', 'NEUTRAL'])

const word = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

/**
 * A check as it stands. A classic status has no `status`: its `state` is both how far it is and how
 * it ended. A check run not started yet (queued, waiting on an approval or another job) is waiting;
 * a cancelled, timed-out or stale one failed, as `readPr` counts it for a merge on green.
 */
function checkOf(entry: GhCheck): PullRequestCheck | undefined {
  const run = entry.__typename === 'CheckRun' || entry.status !== undefined
  const name = word(run ? entry.name : entry.context) ?? word(entry.name) ?? word(entry.context)
  if (name === undefined) return undefined
  let state: PullRequestCheckState
  if (run) {
    const status = word(entry.status)
    const conclusion = word(entry.conclusion) ?? ''
    state = status !== 'COMPLETED' ? (status === 'IN_PROGRESS' ? 'running' : 'waiting') : PASSED.has(conclusion) ? 'passed' : SKIPPED.has(conclusion) ? 'skipped' : 'failed'
  } else {
    const verdict = word(entry.state) ?? ''
    state = verdict === 'SUCCESS' ? 'passed' : verdict === 'PENDING' ? 'running' : verdict === 'EXPECTED' ? 'waiting' : 'failed'
  }
  const startedAt = word(entry.startedAt)
  const endedAt = run && state !== 'running' && state !== 'waiting' ? word(entry.completedAt) : undefined
  const url = word(run ? entry.detailsUrl : entry.targetUrl)
  // A job that never started, skipped, says it started when it ended: its time is no session's.
  return { name, state, ...(startedAt !== undefined && !startedAt.startsWith('0001') ? { startedAt } : {}), ...(endedAt !== undefined && !endedAt.startsWith('0001') ? { endedAt } : {}), ...(url !== undefined ? { url } : {}) }
}

/** The rows gh printed, as each open request's checks, in the order GitHub lists them; a check run again is said once, as it ran last. */
export function parseChecks(output: unknown): RequestChecks[] {
  if (!Array.isArray(output)) return []
  return output.flatMap((row: { url?: unknown; headRefName?: unknown; headRefOid?: unknown; baseRefName?: unknown; mergeable?: unknown; statusCheckRollup?: unknown } | null): RequestChecks[] => {
    if (!row || typeof row.url !== 'string') return []
    // Two workflows may each have a job of the same name (`test`): each is a check of its own, said with its workflow's name.
    const last = new Map<string, PullRequestCheck>()
    for (const entry of Array.isArray(row.statusCheckRollup) ? (row.statusCheckRollup as GhCheck[]) : []) {
      const check = entry && typeof entry === 'object' ? checkOf(entry) : undefined
      if (check === undefined) continue
      const key = [word(entry.workflowName) ?? '', check.name].join('\n')
      const had = last.get(key)
      // One still going wins over one that ended: a session queued again has no start time yet.
      const going = Number(checksGoing([check])) - Number(had !== undefined && checksGoing([had]))
      if (had === undefined || going > 0 || (going === 0 && (check.startedAt ?? '') >= (had.startedAt ?? ''))) last.set(key, check)
    }
    const checks = [...last].map(([key, check], _at, all) => (all.filter(([, other]) => other.name === check.name).length > 1 ? { ...check, name: key.replace(/^\n/, '').replace('\n', ' / ') } : check))
    const head = word(row.headRefOid)
    const branch = word(row.headRefName)
    // GitHub says CONFLICTING once it has worked out it cannot merge it; UNKNOWN while it works on it, which says nothing.
    const conflictsWith = row.mergeable === 'CONFLICTING' ? (word(row.baseRefName) ?? 'its base branch') : undefined
    return [{ url: row.url, ...(head !== undefined ? { head } : {}), ...(branch !== undefined ? { branch } : {}), checks, ...(conflictsWith !== undefined ? { conflictsWith } : {}) }]
  })
}

/** Every open request's checks, of the repository at `cwd` or of `repo`. Throws when gh cannot answer: "none" and "could not tell" must not look alike to a mark that says passed. */
export async function listChecks(cwd: string, repo: string | undefined, gh: GhRunner = nodeGhRunner()): Promise<RequestChecks[]> {
  return parseChecks(JSON.parse(await gh(checksArgs(repo), cwd)) as unknown)
}

/** Whether some check is not over: waiting to start or running. */
export function checksGoing(checks: readonly PullRequestCheck[]): boolean {
  return checks.some(check => check.state === 'waiting' || check.state === 'running')
}

/** A red check, as a session is told it: its name and its page. */
export interface RedCheck {
  name: string
  url?: string | undefined
}

/** `a`, `a and b`, `a, b and c`. */
export const and = (items: readonly string[]): string => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/**
 * The line a session is told a red check in, or several of one workflow's run: github-auto-reply's
 * `/reply` wakes the agent on its own pull request with it, and the press that asks the agent to fix
 * a failed check says it in the same words.
 */
export function redChecksLine(red: readonly RedCheck[]): string {
  const names = and(red.map(r => `"${r.name}"`))
  return red.length === 1 ? `The check ${names} failed (${red[0]!.url ?? 'no link'}).` : `The checks ${and(red.map(r => `"${r.name}" (${r.url ?? 'no link'})`))} failed.`
}

/** The most characters of a failed job's log a session is handed: Claude Code shows its agent no more than the start of an output of twice as many. */
export const LOG_LIMIT = 20_000

/** The GitHub Actions job a check's page is of, by its repository and its id: none for a check of another app, or a commit status. */
export function actionsJobOf(url: string | undefined): { repo: string; job: string } | undefined {
  const match = url?.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/\d+\/job(?:s)?\/(\d+)/)
  return match ? { repo: match[1]!, job: match[2]! } : undefined
}

/**
 * A failed GitHub Actions job's log, its failed steps' (`gh run view --log-failed`), without the
 * job's and the step's names, the times and the colours. While other jobs of its run go on, gh has no
 * log of its failed steps alone: then it is the whole job's. None for a check of another app, or a log
 * gh cannot read (expired, not allowed). Of one longer than `limit`, its end, after a line that says
 * how much is left out and which command prints it all: the reason may stand further up (#3364).
 */
export async function failedLog(url: string | undefined, cwd: string, gh: GhRunner = nodeGhRunner(), limit: number = LOG_LIMIT): Promise<string | undefined> {
  const job = actionsJobOf(url)
  if (job === undefined) return undefined
  const failedSteps = ['run', 'view', '--repo', job.repo, '--job', job.job, '--log-failed']
  // The flag: gh refuses to print a log with colours without it
  const wholeJob = ['api', '--allow-escape-sequences', `repos/${job.repo}/actions/jobs/${job.job}/logs`]
  const ofFailedSteps = await gh(failedSteps, cwd).catch(() => undefined)
  const command = ofFailedSteps !== undefined ? failedSteps : wholeJob
  const lines = stripVTControlCharacters(ofFailedSteps ?? (await gh(wholeJob, cwd).catch(() => '')))
    .split('\n')
    // Only the failed steps' lines begin with the job's and the step's names
    .map(line => (command === failedSteps ? line.replace(/^[^\t]*\t[^\t]*\t/, '') : line).replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').trimEnd())
  const log = lines.join('\n').replace(/^\n+|\n+$/g, '')
  if (log.length <= limit) return log || undefined
  const cut = log.length - limit
  // From the start of a line, unless the last one is over the limit
  const from = log.indexOf('\n', cut - 1) + 1 || cut
  return `(Characters left out here: ${from}. The whole log: gh ${command.join(' ')})\n${log.slice(from)}`
}

/** The line a session is told its pull request's conflict with `base` in: `/reply`'s, and the press's that asks it to fix it. */
export function conflictLine(base: string): string {
  return `It conflicts with ${base}, which moved since.`
}

/** What `/reply`'s skill tells a session woken on a red check to do: the press says it too, for a session with no `/reply`. */
export const FIX_CHECK_ASK =
  'A red check: your pull request is yours until its checks are green. Read why it failed (`github check-log <its address>`). One your change made red: fix it and push. One that fails for a reason outside your change (a flaky test, the runner): re-run its failed jobs once, `gh run rerun <run id> --failed`, the run id in its address (`…/actions/runs/<run id>/job/…`), and wait for them: `gh run watch <run id> --exit-status`. Green, you are done. Red again: fix its cause and push, or, where you cannot, leave it for a person.'

/** What `/reply`'s skill tells a session woken on a conflict to do, as the press says it too. */
export const FIX_CONFLICT_ASK = 'A conflict with the base branch: merge the base branch into your branch, resolve it, and push. Never rebase and never force a push. A conflict you cannot resolve with confidence: leave it for a person.'

/**
 * How a session fixing a conflict or a red check says so on its pull request, as `/reply`'s skill and
 * the press both say it: one comment as it starts, written anew with how it ended (#2887: the
 * reviewer heard of a conflict's fix only from four paragraphs, eleven minutes after it began).
 */
export const FIX_COMMENT_ASK =
  'Fixing a conflict or a red check: say so on the pull request in one comment, written twice. As you start: `github comment <its number> --body "Fixing the conflict with <the base branch> now."`, or "Fixing the red check now.", or "Fixing the conflict with <the base branch> and the red check now." for both; keep the url it answers. When you are also at work on something asked there, name it in that first comment: "Fixing the conflict with main now, then B." When you are done, write that comment anew with how it ended, in one line: `github comment --edit <its url> --body "Merged main in to fix the conflict; tests pass."`. Only when you had to choose something, such as which side of a conflict to keep, add one line saying what you chose. One you cannot fix: that line says what is stuck and that it is left for a person. Post no other comment about it.'

/**
 * What a session is told to fix its pull request: its conflict with the branch it goes into and each
 * failed check in `/reply`'s words, each check's log where GitHub has it, what
 * `/reply`'s skill asks of each, and how it says so on the pull request.
 */
export function fixText(pr: { number: number; url: string }, own: boolean, { conflictsWith, failed }: { conflictsWith?: string | undefined; failed: readonly (RedCheck & { log?: string | undefined })[] }): string {
  const lines = failed.map(check => {
    const line = `- ${redChecksLine([check])}`
    return check.log !== undefined ? `${line}\n  Its log:\n\n${fence(check.log)}` : line
  })
  const conflict = conflictsWith !== undefined ? [`- ${conflictLine(conflictsWith)}`] : []
  const asks = [...(conflictsWith !== undefined ? [FIX_CONFLICT_ASK] : []), ...(failed.length > 0 ? [FIX_CHECK_ASK] : []), FIX_COMMENT_ASK]
  return [`On ${own ? 'your ' : ''}pull request #${pr.number} (${pr.url}):`, ...conflict, ...lines, '', ...asks].join('\n')
}

/** A block of `text` as it is, in a fence longer than any it holds. */
function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(run => run[0].length))
  const ticks = '`'.repeat(longest + 1)
  return `${ticks}\n${text}\n${ticks}`
}
