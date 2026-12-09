import { GitPullRequest } from 'lucide-react'
import { PR_MARKS, Tooltip, TooltipContent, TooltipTrigger, cn, prStateOf, useModuleHost, usePolled, type UiChatLabelsProps } from '@openagt/ui/module'
import { server } from './calls.js'

/** How often a run's requests are read again at GitHub while its page shows: a merge there changes their marks. */
const EVERY_MS = 15_000

/**
 * The run's pull requests, at the right of the row under its message box (`chat.labels`), each as the
 * shell's list of runs marks it (`prs`): the state its row in the sidebar, its title bar and its
 * Changes rows show, so a merge pressed here turns all four at once. While the page shows, its
 * requests are read again at GitHub, its copies' too, which the list then marks them by.
 */
export function RunPrs({ projectId, agentId, prs }: UiChatLabelsProps) {
  const host = useModuleHost()
  usePolled(() => server(host).runPrs(projectId, { agentId }), [], EVERY_MS, [projectId, agentId])
  return <RunPrLabels prs={prs} />
}

/**
 * The run's pull requests, at the right of the row under its message box: one label each (his pick), oldest first, its mark in GitHub's colour for how
 * it stands, as its row in the sidebar marks it, and its number; a link to the request. The
 * state's word is in the label's hover and its name, not drawn. A run that moved its work to a new
 * branch opened a request for each, and all of them are its work. A state not read yet is a plain mark.
 * Its address (`data-pr-url`) is the one its row of the session's work has: the card the label opens
 * on the message box shows that row, its own.
 */
export function RunPrLabels({ prs }: { prs: readonly { number: number; url: string; state?: string | undefined }[] }) {
  if (prs.length === 0) return null
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {prs.map(pr => {
        const state = pr.state === undefined ? undefined : prStateOf(pr.state)
        const mark = state ? PR_MARKS[state] : undefined
        const Icon = mark?.Icon ?? GitPullRequest
        return (
          <Tooltip key={pr.url}>
            <TooltipTrigger
              render={
                <a
                  href={pr.url}
                  data-pr-url={pr.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`PR #${pr.number}${mark ? ` ${mark.word}` : ''}, on GitHub`}
                  className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                />
              }
            >
              <Icon className={cn('size-3.5 shrink-0', mark?.tone)} aria-hidden />
              <span className="tabular-nums text-foreground">#{pr.number}</span>
            </TooltipTrigger>
            <TooltipContent>{`PR #${pr.number}${mark ? `, ${mark.word}` : ''}`}</TooltipContent>
          </Tooltip>
        )
      })}
    </span>
  )
}
