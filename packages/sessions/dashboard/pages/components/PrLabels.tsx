import { GitPullRequest } from 'lucide-react'
import type { PullRequestCheck } from '@openagt/sessions'
import { cn, useViewsAt } from '@openagt/ui/module'
import { Views } from '@openagt/ui/module/sessions'
import { PR_MARKS, prStateOf, type UiSessionProps } from '@openagt/sessions/parts'
import { labelledPrs } from '../lib/labelled-prs.js'
import { askActivity } from '../lib/panes.js'

/**
 * The session's pull requests, at the right of the row under its message box: one label each (his pick), oldest first, its mark in GitHub's colour for how
 * it stands, as its row in the sidebar marks it, and its number, a link to the request; then the mark of its
 * checks (`pr.checks`), a link of its own to them. The
 * state's word is in its name, not drawn; its hover is the card the message box opens (no tooltip
 * over it, his pick 2026-12-10). A session that moved its work to a new
 * branch opened a request for each, and all of them are its work. A state not read yet is a plain mark.
 * Its address (`data-pr-url`) is the one its row of the session's work has: the card the label opens
 * on the message box shows that row, its own.
 * Of many requests only open ones have a label, three at most (`labelledPrs`), then "+N open", which opens the
 * Activity panel, whose Changes list them all (his pick, #3368).
 * Each label is an item of the row itself (`contents`), so many of them go on in its next lines.
 */
export function PrLabels({ prs, session }: { prs: readonly { number: number; url: string; state?: string | undefined; checks?: readonly PullRequestCheck[] | undefined; conflictsWith?: string | undefined }[]; session: UiSessionProps }) {
  const { projectId, sessionId, working } = session
  const checksMarks = useViewsAt('pr.checks', projectId)
  const { shown, more } = labelledPrs(prs)
  if (shown.length === 0) return null
  return (
    <span className="contents">
      {shown.map(pr => {
        const state = pr.state === undefined ? undefined : prStateOf(pr.state)
        const mark = state ? PR_MARKS[state] : undefined
        const Icon = mark?.Icon ?? GitPullRequest
        const checks = pr.checks?.length || pr.conflictsWith !== undefined ? <Views views={checksMarks} props={{ projectId, sessionId, working, pr: { ...pr, state } }} label="pull request checks" /> : null
        return (
          <span
            key={pr.url}
            data-pr-url={pr.url}
            className={cn('inline-flex h-6 shrink-0 items-center rounded-full border border-border text-xs text-muted-foreground transition-colors has-[a:first-child:hover]:bg-accent', checks ? 'pr-0.5' : '')}
          >
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`PR #${pr.number}${mark ? ` ${mark.word}` : ''}, on GitHub`}
              className={cn('inline-flex h-full items-center gap-1 rounded-full pl-2 hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus', checks ? 'pr-1' : 'pr-2')}
            >
              <Icon className={cn('size-3.5 shrink-0', mark?.tone)} aria-hidden />
              <span className="tabular-nums text-foreground">#{pr.number}</span>
            </a>
            {checks}
          </span>
        )
      })}
      {more > 0 && (
        <button
          type="button"
          data-more-prs=""
          aria-label={`${more} more open ${more === 1 ? 'pull request' : 'pull requests'}, in Activity`}
          className="focus-ring inline-flex h-6 shrink-0 items-center rounded-full border border-border px-2 text-xs text-foreground tabular-nums transition-colors hover:bg-accent hover:text-accent-foreground"
          onClick={askActivity}
        >
          {`+${more} open`}
        </button>
      )}
    </span>
  )
}
