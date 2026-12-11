import { useState } from 'react'
import { CircleAlert, CircleCheck, CircleDashed, CircleX, ExternalLink, LoaderCircle, MinusCircle } from 'lucide-react'
import type { PullRequestCheck, PullRequestCheckState } from '@openagt/hooks'
import { Button, HoverCard, HoverCardContent, HoverCardTrigger, cn, formatDuration, useModuleHost, usePolled, type UiPrChecksProps } from '@openagt/ui/module'
import { server } from './calls.js'

// The mark of a pull request's checks, right after its number (`pr.checks`), in the session's
// Changes rows and in its label under the message box (his pick of Claude Code's mock, 12-11): one
// small mark. While they run, an amber ring that fills as each one ends (3 of 7 ended: 3/7 of it);
// all passed, a green check in a circle; one failed, a red x in one. No checks, no mark. Its hover
// lists each check, how it stands and for how long, and a link to them on GitHub, which a click
// on the mark opens too. With one failed, only the failed ones, how many passed, and who fixes it:
// `/reply`, which hands a red check of the agent's own request to it by itself, else a press that
// asks the session to, never while it works. A request that conflicts with the branch it goes into
// (his pick A of the mock, 12-11): an amber circle with "!", which wins over its checks' mark (the
// worst problem wins: conflict, failed, running, passed), its hover saying the conflict above them;
// it is fixed as a red check is.

/** How the checks stand together. */
export type ChecksSum = { kind: 'running'; ended: number; total: number } | { kind: 'passed'; total: number } | { kind: 'failed'; failed: number; total: number }

/** How a request stands for merging, the worst first: its conflict with the branch it goes into (`base`), with how its checks stand, else its checks. */
export type PrSum = { kind: 'conflict'; base: string; checks: ChecksSum | undefined } | ChecksSum

/** How a request stands: its conflict, else its checks; none for a request with neither, which has no mark. */
export function prSum(pr: { checks?: readonly PullRequestCheck[] | undefined; conflictsWith?: string | undefined }): PrSum | undefined {
  const checks = checksSum(pr.checks)
  return pr.conflictsWith !== undefined ? { kind: 'conflict', base: pr.conflictsWith, checks } : checks
}

/** How a request's checks stand together; none for a request with none. */
export function checksSum(checks: readonly PullRequestCheck[] | undefined): ChecksSum | undefined {
  if (!checks || checks.length === 0) return undefined
  const failed = checks.filter(check => check.state === 'failed').length
  if (failed > 0) return { kind: 'failed', failed, total: checks.length }
  const ended = checks.filter(check => check.state !== 'running' && check.state !== 'waiting').length
  return ended < checks.length ? { kind: 'running', ended, total: checks.length } : { kind: 'passed', total: checks.length }
}

/** The mark's name, for a reader who cannot see it, and its hover's title. */
export function checksWords(sum: PrSum): string {
  if (sum.kind === 'conflict') return `Can't merge: conflicts with ${sum.base}`
  if (sum.kind === 'failed') return sum.failed === 1 ? '1 check failed' : `${sum.failed} checks failed`
  if (sum.kind === 'passed') return sum.total === 1 ? 'Its check passed' : `All ${sum.total} checks passed`
  return `Checks running: ${sum.ended} of ${sum.total} done`
}

/** How long a check ran, or runs since it started, as its row says it: "running 3m", "passed 45s", "waiting". */
export function checkTime(check: PullRequestCheck, now: number = Date.now()): string {
  const started = check.startedAt !== undefined ? Date.parse(check.startedAt) : Number.NaN
  const ended = check.endedAt !== undefined ? Date.parse(check.endedAt) : Number.NaN
  if (check.state === 'waiting' || check.state === 'skipped') return check.state
  if (Number.isNaN(started)) return check.state
  const until = check.state === 'running' ? now : ended
  return Number.isNaN(until) ? check.state : `${check.state} ${formatDuration(until - started)}`
}

/** Each state's glyph and colour, in the list of the hover. */
const STATE_MARKS: Record<PullRequestCheckState, { Icon: typeof CircleCheck; tone: string }> = {
  passed: { Icon: CircleCheck, tone: 'text-success' },
  failed: { Icon: CircleX, tone: 'text-danger' },
  running: { Icon: LoaderCircle, tone: 'text-warning' },
  waiting: { Icon: CircleDashed, tone: 'text-muted-foreground' },
  skipped: { Icon: MinusCircle, tone: 'text-muted-foreground' },
}

/** The amber ring, filled as far as the checks have ended. */
function Ring({ ended, total }: { ended: number; total: number }) {
  const r = 5.25
  const around = 2 * Math.PI * r
  return (
    <svg viewBox="0 0 14 14" className="size-3.5 shrink-0 -rotate-90 text-warning" aria-hidden>
      <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeOpacity={0.3} strokeWidth={1.75} />
      {ended > 0 && <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap={ended < total ? 'round' : 'butt'} strokeDasharray={`${(around * ended) / total} ${around}`} />}
    </svg>
  )
}

/** The mark alone: the "!", the ring, the check or the x. */
export function ChecksGlyph({ sum }: { sum: PrSum }) {
  if (sum.kind === 'conflict') return <CircleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />
  if (sum.kind === 'running') return <Ring ended={sum.ended} total={sum.total} />
  const Icon = sum.kind === 'passed' ? CircleCheck : CircleX
  return <Icon className={cn('size-3.5 shrink-0', sum.kind === 'passed' ? 'text-success' : 'text-danger')} aria-hidden />
}

/**
 * The mark of the run's request `pr`: its conflict or its checks, a link to them on GitHub (to the
 * request, for a conflict, whose page says it) with each one in its hover. Drawn for an open request
 * (a draft too), or one whose state is not read yet: a merged or closed one has nothing to wait on.
 */
export function ChecksMark({ projectId, agentId, working, pr }: UiPrChecksProps) {
  const sum = prSum(pr)
  if (sum === undefined || pr.state === 'merged' || pr.state === 'closed') return null
  const words = checksWords(sum)
  return (
    <HoverCard>
      <HoverCardTrigger
        href={sum.kind === 'conflict' ? pr.url : `${pr.url}/checks`}
        target="_blank"
        rel="noreferrer"
        data-checks-mark=""
        aria-label={`${words}, on GitHub`}
        className="focus-ring grid size-5 shrink-0 place-items-center rounded-full hover:bg-foreground/10"
      >
        <ChecksGlyph sum={sum} />
      </HoverCardTrigger>
      <HoverCardContent className="w-72 text-sm" align="start">
        <ChecksCard projectId={projectId} agentId={agentId} working={working} pr={pr} sum={sum} />
      </HoverCardContent>
    </HoverCard>
  )
}

/**
 * The hover: the conflict, the checks, or the failed ones, who fixes them, and the way to GitHub.
 * Drawn in the mark's card. Under a conflict, checks that all passed are one row.
 */
export function ChecksCard({ projectId, agentId, working, pr, sum }: UiPrChecksProps & { sum: PrSum }) {
  const conflict = sum.kind === 'conflict' ? sum : undefined
  const checksOf = conflict ? conflict.checks : (sum as ChecksSum)
  const checks = pr.checks ?? []
  const failed = checksOf?.kind === 'failed'
  const allPassed = conflict !== undefined && checksOf?.kind === 'passed'
  const shown = allPassed ? [] : failed ? checks.filter(check => check.state === 'failed') : checks
  const passed = checks.filter(check => check.state === 'passed' || check.state === 'skipped').length
  const going = checks.filter(check => check.state === 'running' || check.state === 'waiting').length
  const failedUrl = shown.find(check => check.url !== undefined)?.url
  return (
    <div className="flex flex-col gap-2">
      <p className="font-medium">{checksWords(sum)}</p>
      <ul className="flex flex-col gap-1" aria-label={conflict ? 'Problems' : failed ? 'Failed checks' : 'Checks'}>
        {conflict && (
          <li className="flex min-w-0 items-center gap-2">
            <CircleAlert className="size-3.5 shrink-0 text-warning" aria-hidden />
            <span className="min-w-0 flex-1 truncate">Conflicts with {conflict.base}</span>
          </li>
        )}
        {allPassed && checksOf && (
          <li className="flex min-w-0 items-center gap-2">
            <CircleCheck className="size-3.5 shrink-0 text-success" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{checksWords(checksOf)}</span>
          </li>
        )}
        {shown.map(check => {
          const { Icon, tone } = STATE_MARKS[check.state]
          return (
            <li key={check.name} className="flex min-w-0 items-center gap-2">
              <Icon className={cn('size-3.5 shrink-0', tone, check.state === 'running' && 'motion-safe:animate-spin')} aria-hidden />
              <span className="min-w-0 flex-1 truncate" title={check.name}>
                {check.name}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{checkTime(check)}</span>
            </li>
          )
        })}
      </ul>
      {failed && (passed > 0 || going > 0) && <p className="text-xs text-muted-foreground">{[...(passed > 0 ? [`${passed} passed`] : []), ...(going > 0 ? [`${going} still running`] : [])].join(' · ')}</p>}
      {(failed || conflict) && <FixPart projectId={projectId} agentId={agentId} working={working} url={pr.url} what={conflict && failed ? 'the conflict and the failed check' : conflict ? 'the conflict' : 'the failed check'} />}
      <a
        href={failed && failedUrl !== undefined ? failedUrl : conflict ? pr.url : `${pr.url}/checks`}
        target="_blank"
        rel="noreferrer"
        className="focus-ring -mx-1 flex items-center gap-1.5 self-start rounded-sm px-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
      >
        {failed ? (shown.length === 1 ? 'Open the failed check' : 'Open the failed checks') : conflict ? 'Open the pull request on GitHub' : 'Open checks on GitHub'}
        <ExternalLink className="size-3" aria-hidden />
      </a>
    </div>
  )
}

/** How often the hover asks again who fixes what failed, while it is open: a press here, then the run starting on it. */
const HELP_MS = 3_000

/**
 * Who fixes a conflict or a failed check (`what`). `/reply` on, on the agent's own request: it hands
 * it them by itself, and "Fixing…" once the session works. Else a press that goes on with the session
 * with the conflict and each failed check with the end of its log, in `/reply`'s words; no press
 * while the session works, which says "Fixing…" when the press here is what it works on. Never two fixes at once.
 */
function FixPart({ projectId, agentId, working, url, what }: { projectId: string; agentId: string; working: boolean; url: string; what: string }) {
  const host = useModuleHost()
  const { value: help, reload } = usePolled(() => server(host).checksHelp(projectId, { agentId, url }), undefined, HELP_MS, [projectId, agentId, url])
  const [pressing, setPressing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (help === undefined) return null
  if (working) return help.reply || help.asked ? <Fixing /> : null
  if (help.reply) return <p className="text-xs text-muted-foreground">The agent fixes it: /reply hands it {what}.</p>
  const press = async () => {
    setPressing(true)
    setError(null)
    const done = await server(host)
      .fixPr(projectId, { agentId, url })
      .catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    setPressing(false)
    if (!done.ok) setError(done.error)
    else await reload()
  }
  return (
    <div className="flex flex-col gap-1">
      {help.asked ? (
        <Fixing />
      ) : (
        <Button size="sm" variant="secondary" className="self-start" loading={pressing} onClick={() => void press()}>
          Ask the agent to fix it
        </Button>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

function Fixing() {
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <LoaderCircle className="size-3 motion-safe:animate-spin" aria-hidden />
      Fixing…
    </p>
  )
}
