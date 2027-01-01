import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger, cn, formatRelative, inPlace, needState, useModuleHost, useProjectLabel, waitingKey, type WaitingItem } from '@openagt/ui/module'
import { SessionMark, PR_MARKS } from '@openagt/sessions/parts'

/** How many rows show before the list offers the rest. */
const SHOWN_AT_FIRST = 5

/** The mark of a request waiting to be merged: an open one's, as the sidebar's rows mark it. */
const PR_OPEN = PR_MARKS.open

/** Where a click on the row takes the person, said on its hover: the session it is about, else the page that fixes it. */
function hoverOf(item: WaitingItem): string {
  return item.session === undefined && item.fix !== undefined && 'href' in item.fix ? item.fix.label : 'Open the session'
}

/** The page a row's item opens when it is about no session: a page on the web that fixes it. */
function pageOf(item: WaitingItem): string | undefined {
  return item.fix !== undefined && 'href' in item.fix ? item.fix.href : undefined
}

/** One row of what waits on the person. */
interface WaitingRow {
  key: string
  item: WaitingItem
  /** Where a click takes the person, said under the pointer. */
  hint: string
  /** How long ago, "2d ago"; empty when not known. */
  since: string
  /** The address a click opens: the session, else the page that fixes it; none for a row that has nowhere to go. */
  href: string | undefined
}

/**
 * What waits on the person, row by row: the first few, the press that shows the rest, and whether
 * the rows are of several projects, which only then name theirs. Every row about a session opens it; a
 * request opened anywhere else, by hand or by a session this dashboard never ran, opens on the git host.
 */
function useWaitingRows(items: readonly WaitingItem[]) {
  const host = useModuleHost()
  const [all, setAll] = useState(false)
  // A line that would offer one more row costs as much room as that row: the list shows whole then.
  const hidden = holdsBack(items) ? items.length - SHOWN_AT_FIRST : 0
  const shown = all || hidden === 0 ? items : items.slice(0, SHOWN_AT_FIRST)
  const rows: WaitingRow[] = shown.map(item => ({
    key: waitingKey(item),
    item,
    hint: hoverOf(item),
    since: formatRelative(item.since, ''),
    href: item.session !== undefined ? host.sessionHref(item.projectId, item.session) : pageOf(item),
  }))
  return {
    rows,
    /** The press under the rows, while some are held back or all are shown: its words and what it does. */
    more: hidden > 0 ? { words: all ? 'Show fewer' : `Show ${hidden} more`, toggle: () => setAll(!all) } : undefined,
    /** The rows are of several projects: each names its own. */
    projects: new Set(items.map(item => item.projectId)).size > 1,
  }
}

/** Whether the list holds rows back, so its heading says how many there are in all. */
export function holdsBack(items: readonly WaitingItem[]): boolean {
  return items.length - SHOWN_AT_FIRST > 1
}

/**
 * The things only a person can clear (#632/#1139), one row each, as "Waiting on human"
 * lists them: what is needed, by the sidebar's waiting hexagon in its colour, the
 * session's name as the sidebar says it, then what it is about, its project, how long ago, and an arrow
 * to where the row goes. A row is one line that lights up under the pointer, with no rule between
 * rows and no panel around them (his picks). The rows read as columns: what is needed takes one
 * width, so every name starts at one place, and the time is set right. The project is named only
 * when the rows are of several: on one project's page every row would say the same word. The first
 * few show, and a line offers the rest, so a long queue does not push everything under it off the
 * page.
 */
export function WaitingList({ items }: { items: readonly WaitingItem[] }) {
  const { rows, more, projects } = useWaitingRows(items)
  const host = useModuleHost()
  const label = useProjectLabel()
  // In a list wider than a phone, the rows share one grid: what is needed is its first column, as wide as the
  // widest row's words, a teammate's name in them included ("Rom · Needs merge", #2534), so every
  // name still starts at one place and no words run under it: 7rem at least, and at most 40% of a
  // narrow list, where they are cut short before the names are. The rest of a row lays itself out.
  const rowClass =
    'focus-ring w-full items-center overflow-hidden whitespace-nowrap rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent/40 @md:col-span-full @md:grid @md:grid-cols-subgrid @md:gap-3 @max-md:flex @max-md:flex-wrap @max-md:gap-x-3 @max-md:gap-y-0.5'
  return (
    // Pulled out by the rows' own inset, so their marks start where the heading does. A row lays itself out by the
    // list's own width, not the window's: beside another card in a narrow window it has a phone's room (#3326).
    <div className="@container -mx-2">
      <ul className="@md:grid @md:grid-cols-[fit-content(40%)_minmax(0,1fr)]">
        {rows.map(({ key, item, hint, since, href }) => {
          const { projectId, session } = item
          const row = (
            <>
              {/* The sidebar's waiting hexagon, in the colour of what is needed; the words quiet, as the sidebar's (his ask, 2026-11-26). */}
              <span className="flex min-w-0 items-center gap-2 @md:min-w-28 @md:max-w-56 @max-md:flex-1">
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <SessionMark status={needState(item)} />
                </span>
                <span className="truncate text-xs text-muted-foreground">{item.words}</span>
              </span>
              {/* The rest of the row, in a line of its own beside the words; in a narrow list its parts are the row's own, each placed where it goes. */}
              <span className="flex min-w-0 items-center gap-3 @max-md:contents">
                {/* The name and what it is about give up width, each cut short with an ellipsis: in a
                    narrow column the row still fits, and nothing scrolls sideways. In a narrow list they
                    stand under what is needed, where, and since when: a count beside the name, a line of
                    its own only for a question, so a row is no taller than what it says (#3404). */}
                <span
                  className={cn(
                    '@md:contents @max-md:order-1 @max-md:flex @max-md:min-w-0 @max-md:basis-full',
                    item.mark === 'question' ? '@max-md:flex-col @max-md:gap-y-0.5' : '@max-md:items-center @max-md:gap-x-2',
                  )}
                >
                  {/* A request to merge has its mark after the name, as a sidebar row has it. */}
                  <span className="flex min-w-0 shrink items-center gap-1 @md:max-w-[50%]">
                    <span title={item.title} className="min-w-0 truncate text-foreground">{item.title}</span>
                    {item.mark === 'pull-request' && <PR_OPEN.Icon className={cn('size-3 shrink-0', PR_OPEN.tone)} aria-hidden />}
                  </span>
                  {/* A count is never cut; a question keeps room for its first words. */}
                  <span className={cn('truncate text-muted-foreground @md:grow', item.mark === 'question' ? '@max-md:min-w-0 @md:min-w-24' : 'min-w-0 shrink-0')}>{item.detail}</span>
                </span>
                {projects && <span className="shrink-0 text-xs text-muted-foreground">{label(item.projectId, item.projectName)}</span>}
                <span className="min-w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{since}</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </span>
            </>
          )
          // A row with nowhere to go is no press: it only says what waits.
          if (href === undefined) {
            return (
              <li key={key} className="@md:col-span-full @md:grid @md:grid-cols-subgrid">
                <div className={cn(rowClass, 'hover:bg-transparent')}>{row}</div>
              </li>
            )
          }
          return (
            <li key={key} className="@md:col-span-full @md:grid @md:grid-cols-subgrid">
              <Tooltip>
                <TooltipTrigger
                  render={<a href={href} {...(session !== undefined ? { onClick: inPlace(() => host.openSession(projectId, session)) } : { target: '_blank', rel: 'noreferrer' })} className={rowClass} />}
                >
                  {row}
                </TooltipTrigger>
                <TooltipContent>{hint}</TooltipContent>
              </Tooltip>
            </li>
          )
        })}
      </ul>
      {more && (
        <button type="button" onClick={more.toggle} className="focus-ring mt-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground">
          {more.words}
        </button>
      )}
    </div>
  )
}
