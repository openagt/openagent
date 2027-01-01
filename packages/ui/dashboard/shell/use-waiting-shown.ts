import { useEffect, useMemo, useState } from 'react'
import type { ProjectionRead, Waiting } from '../../src/index.js'
import { onWaiting } from '../rpc/reads.js'
import { sessionsAgain, useSessionsPace } from '../lib/sessions-changed.js'
import { usePolled } from '../lib/use-async.js'
import { stillListed, waitingOn, withoutItems, withoutSessions } from '../lib/use-waiting.js'

/** Stable initial for the poll of what waits on the person, so it does not churn on every render. */
const EMPTY_WAITING: ProjectionRead<Waiting> = { items: [], whole: [] }

/** The items of `items` in `project`, or all of them: a session with no project that has a copy of it waits in its list too. */
const waitingIn = (items: readonly Waiting[], project: string | null) => (project ? items.filter(item => item.projectId === project || item.under?.includes(project)) : items)

/** What waits on the person, as the pages show it in the picked project `scope` and the sidebar in its `column`'s, without what waited on the sessions `deleted` here. */
export function useWaitingShown({ scope, column, deleted }: { scope: string | null; column: string | null; deleted: ReadonlySet<string> }) {
  // The cross-project "needs you" queue (#632): open PRs to review, questions to answer, work left
  // on this computer. Polled here in the shell so the sidebar's badge, the marks of its sessions and the
  // Overview card share one poll. Read again the moment a session changes, as the sidebar
  // is, and every five seconds for what no session tells (a pull request on the git host, read no more
  // often for it, its listing being cached); while OpenAgent tells of every change, every fifteen:
  // each read costs it a tenth of a second, and every tab open made twelve a minute.
  // The read as a whole goes to every part as `all` (a module's notifier among them), which tells of
  // every project's items whichever one is picked, and also needs to know which projects the poll
  // actually reached before it calls anything "new" (#1625).
  const { value: waitingPolled, state: waitingState } = usePolled<ProjectionRead<Waiting>>(
    onWaiting,
    EMPTY_WAITING,
    useSessionsPace(5000),
    [],
    { remember: 'waiting', stored: true },
    sessionsAgain(undefined),
  )
  // What waited on the sessions a message or an answer sent from this page goes on with: it goes the
  // moment it is sent. A read lists it for seconds more, until the session's own process is up and its
  // record says it works. Kept out until a read no longer lists it: the session may wait on it again.
  const [wentOn, setWentOn] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => setWentOn(over => stillListed(over, waitingPolled)), [waitingPolled])
  const waitingRead = useMemo(() => withoutItems(withoutSessions(waitingPolled, deleted), wentOn), [waitingPolled, deleted, wentOn])
  /** Session `id` goes on: what waited on it waits on the person no more. */
  const goneOn = (id: string) => {
    const waited = waitingOn(waitingPolled, id)
    if (waited.length > 0) setWentOn(over => new Set([...over, ...waited]))
  }

  const waiting = useMemo(() => waitingIn(waitingRead.items, scope), [waitingRead, scope])
  // What every part that shows it reads, a module's card among them: one object while the read stands.
  const waitingShown = useMemo(() => ({ items: waiting, state: waitingState, all: waitingRead }), [waiting, waitingState, waitingRead])
  // The same in the sidebar's column, for the project it shows.
  const columnWaiting = useMemo(() => (column === scope ? waiting : waitingIn(waitingRead.items, column)), [column, scope, waiting, waitingRead])
  return { waiting, waitingShown, columnWaiting, goneOn }
}
