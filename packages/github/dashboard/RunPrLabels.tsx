import { useContext } from 'react'
import { GitPullRequest } from 'lucide-react'
import type { PullRequestCheck } from '@openagt/sessions'
import { cn, useModuleHost, usePolled } from '@openagt/ui/module'
import { labelledPrs, OpenActivity, PR_MARKS, partPrs, prStateOf, type UiChatPartProps, type UiRunProps } from '@openagt/sessions/parts'
import { ChecksMark } from './ChecksMark.js'
import { server } from './calls.js'

/** How often a run's requests are read again at GitHub while its page shows: a merge there changes their marks, and their checks fill theirs. */
const EVERY_MS = 15_000

/**
 * The run's pull requests, at the right of the row under its message box (`chat.part` at `labels`), each as the
 * shell's list of runs marks it: the state its row in the sidebar, its title bar and its
 * Changes rows show, so a merge pressed here turns all four at once. While the page shows, its
 * requests are read again at GitHub, its copies' too, with their open ones' checks, which the list then marks them by.
 */
export function RunPrs({ projectId, agentId, working, ...prs }: UiChatPartProps) {
  const host = useModuleHost()
  usePolled(() => server(host).runPrs(projectId, { agentId }), [], EVERY_MS, [projectId, agentId])
  return <RunPrLabels prs={partPrs(prs)} run={{ projectId, agentId, working }} />
}

/**
 * The run's pull requests, at the right of the row under its message box: one label each (his pick), oldest first, its mark in GitHub's colour for how
 * it stands, as its row in the sidebar marks it, and its number, a link to the request; then, given the run, the mark of its
 * checks (`ChecksMark`), a link of its own to them. The
 * state's word is in its name, not drawn; its hover is the card the message box opens (no tooltip
 * over it, his pick 2026-12-10). A run that moved its work to a new
 * branch opened a request for each, and all of them are its work. A state not read yet is a plain mark.
 * Its address (`data-pr-url`) is the one its row of the session's work has: the card the label opens
 * on the message box shows that row, its own.
 * Of many requests only open ones have a label, three at most (`labelledPrs`), then "+N open", which opens the
 * Activity panel, whose Changes list them all (his pick, #3368).
 * Each label is an item of the row itself (`contents`), so many of them go on in its next lines.
 */
export function RunPrLabels({ prs, run }: { prs: readonly { number: number; url: string; state?: string | undefined; checks?: readonly PullRequestCheck[] | undefined; conflictsWith?: string | undefined }[]; run?: UiRunProps }) {
  const openActivity = useContext(OpenActivity)
  const { shown, more } = labelledPrs(prs)
  if (shown.length === 0) return null
  return (
    <span className="contents">
      {shown.map(pr => {
        const state = pr.state === undefined ? undefined : prStateOf(pr.state)
        const mark = state ? PR_MARKS[state] : undefined
        const Icon = mark?.Icon ?? GitPullRequest
        const checks = run !== undefined && (pr.checks?.length || pr.conflictsWith !== undefined) ? <ChecksMark {...run} pr={{ ...pr, state }} /> : null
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
          onClick={openActivity}
        >
          {`+${more} open`}
        </button>
      )}
    </span>
  )
}
