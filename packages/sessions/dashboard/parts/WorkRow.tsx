import { createContext, useContext, type ReactNode } from 'react'
import { FileDiff, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from 'lucide-react'
import type { PullRequestCheck, PullRequestDiff, PullRequestState } from '../../src/pull-request.js'
import { cn, Linked, Tooltip, TooltipContent, TooltipTrigger } from '@openagt/ui/module'
import { prTone } from './EnvironmentRow.js'

// A repo's row in the Changes of a session's Activity panel, drawn by the module whose work it is
// (`chat.part` at `work`): one per pull request of the project the session opened before its last, the oldest
// first, then the project's, then one per copy of a repo the session holds work in, and one per
// other pull request of that copy, each read and taken further alike, and one per pull request the
// session opened in a repo it holds no copy of.

/**
 * Where the rows are drawn: the Activity panel's Changes, or the card of the next step on the message
 * box, which shows the first of them with a step waiting (NextStep). There the repo's name reads in
 * full and in the foreground, as the card's subject.
 */
export const WorkRowPlace = createContext<'activity' | 'line'>('activity')

/**
 * What a row's count opens, and its name too on a row with no pull request: the Changes tab of its repo (none
 * for the project), in the side panel. On a row with one, the name and the number open the request.
 */
export const OpenChanges = createContext<((repo?: string) => void) | undefined>(undefined)

/** Opens the session's Activity panel, whose Changes list every pull request: what the labels' "+N open" under the message box presses. */
export const OpenActivity = createContext<(() => void) | undefined>(undefined)

/**
 * Whether the rows say their pull requests' titles, in the Changes of a session with many: rows of one
 * repo differ by nothing else. A project's row says it in place of the project's name, a copy's
 * after the repo's; the count its request has at its git host is then in the hover, to leave the title its room.
 */
export const TitledRows = createContext(false)

/**
 * What a row draws after its pull request's number, before its count: the mark of the request's checks
 * (the modules' `pr.checks`), given by where the rows are drawn, which knows whose run they are.
 */
export const PrChecksAt = createContext<((pr: WorkRowPr) => ReactNode) | undefined>(undefined)

/** A row's pull request: its number and address, how it stands, its title, its lines added and taken out, its checks and the branch it conflicts with, as its git host module last read them. */
export type WorkRowPr = { number: number; url: string; state?: string | undefined; title?: string | undefined; diff?: PullRequestDiff | undefined; checks?: readonly PullRequestCheck[] | undefined; conflictsWith?: string | undefined }

/**
 * Whether a row's steps are its chevron's menu alone, the next one first, with no press beside it
 * (his pick, 12-11): on a row with a pull request in the Activity panel, where the repo, its number,
 * its checks' mark and its count leave no room for words on one line, and an icon of Merge PR read
 * as the request's own mark, on the one press that cannot be undone.
 */
export const StepsInMenu = createContext(false)

/**
 * The class of words a row's next step says beside its press (`HandoffOffers`): no width of their
 * own, they fill what the row has left and are cut there, so they never push the repo's name out or
 * draw over what it holds.
 */
export const NOTE_CLASS = 'w-0 min-w-0 flex-1 truncate'

/**
 * One repo's row, as Claude Code's Changes rows: a mark (a pull request's, in its state's colour,
 * else a change's), the repo's name in grey, its pull request's number, what its branch holds
 * (+N −N), and at its end the next step. Its request's checks have a mark of their own after its number (`pr.checks`). Every row has this one shape, so their presses line up.
 * In the Activity panel a row with a pull request is one line: its steps are its chevron's menu (`StepsInMenu`), its gaps 8 and 4,
 * and its checks' mark and its count are at its right end, beside the chevron (#2785).
 * The branch and the folder are its name's hover. With a pull request, the mark, the name and the number are one
 * link to it, whose hover says the request's title and state first, and a request merged or closed
 * says "Merged" or "Closed" at the row's end when it has no step, nor words, of its own.
 */
export function WorkRow({
  name,
  project = false,
  branch,
  path,
  summary,
  pr,
  actions,
  error,
  setAside = false,
}: {
  /** The repo's name: the project's, or the copy's in the session's folder. With its request's number, the row's name: a session's requests of one repo each have a row. */
  name: string
  /** The session's own project. */
  project?: boolean
  /** The branch, said in the name's hover. */
  branch?: string | undefined
  /** Where the work is on this computer, said with the branch's whole name in its hover. */
  path?: string | undefined
  /** What the branch holds, in a phrase. */
  summary?: ReactNode
  pr?: WorkRowPr | undefined
  /** The next step (Commit, Open PR, Merge), or the words that stand where it would be. */
  actions?: ReactNode
  /** Why the next step just failed. */
  error?: string | null | undefined
  /** The person discarded its work: its steps are still offered here, and nothing waits, so the next step's card on the message box leaves it out. */
  setAside?: boolean | undefined
}) {
  const state = pr?.state?.toLowerCase()
  const Mark = pr ? (state === 'merged' ? GitMerge : state === 'closed' ? GitPullRequestClosed : state === 'draft' ? GitPullRequestDraft : GitPullRequest) : FileDiff
  const ended = state === 'merged' ? 'Merged' : state === 'closed' ? 'Closed' : undefined
  const onLine = useContext(WorkRowPlace) === 'line'
  const openChanges = useContext(OpenChanges)
  const checksOf = useContext(PrChecksAt)
  const titled = useContext(TitledRows) ? pr?.title : undefined
  // A titled row's mark says it, and the line it is folded under.
  const endedWord = titled === undefined ? ended : undefined
  const count = titled !== undefined && pr?.diff ? `+${pr.diff.additions} −${pr.diff.deletions}` : undefined
  const nameClass = cn('min-w-0 truncate', onLine ? 'font-medium' : 'text-muted-foreground')
  // A row with a request in the Activity panel: one line, its steps its chevron's menu.
  const inMenu = pr !== undefined && !onLine
  const where = [project ? `${name} (the project)` : name, branch, path].filter(Boolean).join('\n')
  return (
    <div data-work-row {...(pr ? { 'data-pr-url': pr.url } : {})} {...(setAside ? { 'data-set-aside': '' } : {})} {...(ended ? { 'data-ended': state } : {})} role="group" aria-label={`${name}${pr ? ` #${pr.number}` : ''}: its work`} className="flex flex-col">
      {/* When the repo, its request and its count do not fit beside the press, the press goes on a line of its own
          under them (#2686): cut to the room it left, the name was a sliver of its first letter. A row whose steps are its
          menu stays one line: the chevron leaves the name its room, and only what a press said, a refusal, goes under. */}
      <div className={cn('flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 rounded-md text-sm', !onLine && '-mx-1.5 px-1.5 hover:bg-accent')}>
        {!pr && <Mark className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        {/* The repo, its request and what its branch holds take their own width; the words beside the press have
            what is left. A name wider than the whole row is cut, and nothing is drawn over anything else. */}
        <div className={cn('flex min-w-0 items-center', inMenu ? 'flex-1 basis-0 gap-1' : 'shrink gap-2')}>
          {pr ? (
            <Tooltip>
              {/* The mark, the repo's name and the request's number are one link to the request: all that names
                  it, so a name cut to one letter still leads there. */}
              <TooltipTrigger
                render={<a href={pr.url} target="_blank" rel="noreferrer" aria-label={`${name} #${pr.number}`} className="focus-ring group/pr flex min-w-0 items-center gap-2 rounded-sm" />}
              >
                <Mark className={cn('size-4 shrink-0', prTone(state as PullRequestState | undefined))} aria-hidden />
                <span className="flex min-w-0 items-center gap-2">
                  {(titled === undefined || !project) && <span className={cn(nameClass, 'group-hover/pr:underline', titled !== undefined && 'max-w-1/3 shrink-0')}>{name}</span>}
                  <span className="shrink-0 text-muted-foreground group-hover/pr:text-foreground group-hover/pr:underline">{`#${pr.number}`}</span>
                  {titled !== undefined && <span className={cn('min-w-0 truncate group-hover/pr:underline', ended && 'text-muted-foreground')}>{titled}</span>}
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-80 wrap-anywhere whitespace-pre-line">{`${[pr.title || `PR #${pr.number}`, state, count].filter(Boolean).join(' · ')}\n${where}`}</TooltipContent>
            </Tooltip>
          ) : (
            <Tooltip>
              {/* The repo's name opens its changes, as its count does: a row with nothing committed yet has no count to press. */}
              <TooltipTrigger
                render={
                  openChanges ? (
                    <button type="button" aria-label={`${name}: its changes`} className={cn(nameClass, 'focus-ring rounded-sm text-left hover:underline')} onClick={() => openChanges(project ? undefined : name)} />
                  ) : (
                    <span className={nameClass} />
                  )
                }
              >
                {name}
              </TooltipTrigger>
              <TooltipContent className="max-w-80 wrap-anywhere whitespace-pre-line">{where}</TooltipContent>
            </Tooltip>
          )}
          {/* Its checks (a link of their own, beside the request's) and its count: after its number, or, on a row whose
              steps are its menu, at its right end beside the chevron (#2785), in the same place from row to row. */}
          <span className={cn('flex shrink-0 items-center empty:hidden', inMenu ? 'ml-auto gap-1' : 'gap-2')}>
            {pr && checksOf?.(pr)}
            {summary && count === undefined &&
              (openChanges ? (
                // Without a request, the pointer's second place for it: the name is the press a keyboard and a screen
                // reader find. With one, the name leads to the request, and the count is the only press for the changes.
                <button
                  type="button"
                  {...(pr ? { 'aria-label': `${name}: its changes` } : { tabIndex: -1, 'aria-hidden': true })}
                  className="focus-ring flex min-w-0 shrink-0 items-center rounded-sm px-1 text-xs hover:bg-foreground/10"
                  onClick={() => openChanges(project ? undefined : name)}
                >
                  {summary}
                </button>
              ) : (
                <span className="flex min-w-0 shrink-0 items-center text-xs">{summary}</span>
              ))}
          </span>
        </div>
        {/* What it says beside its press has no width of its own (`NOTE_CLASS`) and gives way first; its press keeps its own, on a line of its own when it must.
            A request merged or closed says so where its step would be, while nothing else stands there: the word is drawn only as the span's one child. */}
        {(actions || endedWord) && (
          <span className={cn('flex items-center justify-end gap-2 empty:hidden', inMenu ? 'flex-initial' : 'flex-1')}>
            {endedWord && <span className="hidden text-xs text-muted-foreground only:inline">{endedWord}</span>}
            <StepsInMenu.Provider value={inMenu}>{actions}</StepsInMenu.Provider>
          </span>
        )}
      </div>
      {error && (
        <span role="alert" className="block pb-1 pl-7 text-xs whitespace-pre-line text-danger">
          <Linked text={error} />
        </span>
      )}
    </div>
  )
}
