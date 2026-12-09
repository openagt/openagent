import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { onCheckoutUpdate, type CheckoutUpdate } from '../rpc/update.js'
import { useOutdatedPage } from './build-watch.js'
import { usePolled } from './use-async.js'

// An update of OpenAgent as the rail's Settings gear and Settings' Updates row say it (Rom's pick D2):
// while OpenAgent starts again into an update, its sessions paused, a blue badge with an up arrow;
// after, a still blue dot until Settings › Updates is opened. The session's chat says nothing of it.
// "After" is this browser's: the commit it last saw in Settings › Updates is kept here, and one that
// runs since is an update not seen yet, whenever and however it came (an update pressed elsewhere,
// the machine kept on main). An install from npm has no commit: its update is the page that runs
// another build than OpenAgent serves (`build-watch.ts`), until it loads the new one.

/** How often the page asks while no update goes, and while one builds or starts again. */
const EVERY_MS = 15_000
const UPDATING_EVERY_MS = 2_000

/** Where this browser keeps the commit it last saw in Settings › Updates. */
const SEEN_KEY = 'openagent:update-seen'

/** An update of OpenAgent, as the page says it. */
export interface UpdateNotice {
  /** OpenAgent is starting again into an update: the sessions are paused, and go on by themselves. */
  updating: boolean
  /** It was updated, and Settings › Updates was not opened since: to the commit `to` from `from`, where it runs from a git checkout. */
  updated?: { from?: string; to?: string }
  /** Settings › Updates was opened: what runs now is seen. */
  see: () => void
}

export const UpdateNoticeContext = createContext<UpdateNotice>({ updating: false, see: () => {} })

/** The update notice the page's shell provides. */
export function useUpdateNotice(): UpdateNotice {
  return useContext(UpdateNoticeContext)
}

const seenListeners = new Set<() => void>()

function readSeen(): string | null {
  try {
    return globalThis.localStorage?.getItem(SEEN_KEY) ?? null
  } catch {
    return null
  }
}

function writeSeen(commit: string): void {
  try {
    globalThis.localStorage?.setItem(SEEN_KEY, commit)
  } catch {
    // A browser that keeps nothing says no update.
  }
  for (const listener of seenListeners) listener()
}

function onSeen(listener: () => void): () => void {
  seenListeners.add(listener)
  // Another tab of this browser that opened Settings › Updates.
  const stored = (event: StorageEvent): void => {
    if (event.key === SEEN_KEY) listener()
  }
  addEventListener('storage', stored)
  return () => {
    seenListeners.delete(listener)
    removeEventListener('storage', stored)
  }
}

/**
 * Where an update of OpenAgent stands, for the shell to provide: `down`, OpenAgent does not answer.
 * An update read building that OpenAgent then stops answering is starting again into it: the step
 * between, a few seconds long, may fall between two reads.
 */
export function useUpdateNoticeOf(down: boolean): UpdateNotice {
  const [often, setOften] = useState(false)
  const { value: update } = usePolled<CheckoutUpdate | null | undefined>(onCheckoutUpdate, undefined, often ? UPDATING_EVERY_MS : EVERY_MS, [])
  const step = update?.state.step
  const going = step === 'building' || step === 'restarting'
  if (going !== often) setOften(going)
  const seen = useSyncExternalStore(onSeen, readSeen, () => null)
  const outdated = useOutdatedPage()
  const commit = update?.commit
  // The first this browser sees is no update: it is what runs.
  useEffect(() => {
    if (commit !== undefined && seen === null) writeSeen(commit)
  }, [commit, seen])
  const see = useCallback(() => {
    if (commit !== undefined) writeSeen(commit)
  }, [commit])
  const updating = step === 'restarting' || (step === 'building' && down)
  const unseen = !updating && commit !== undefined && seen !== null && seen !== commit
  const updatedUnder = !updating && !unseen && outdated
  return useMemo(
    () => ({ updating, ...(unseen ? { updated: { from: seen, to: commit } } : updatedUnder ? { updated: {} } : {}), see }),
    [updating, unseen, updatedUnder, seen, commit, see],
  )
}

/** What the gear's hover and the Updates row say of an update. */
export function noticeWords(notice: UpdateNotice): string | undefined {
  if (notice.updating) return 'Updating OpenAgent'
  if (notice.updated) return `OpenAgent updated${notice.updated.to !== undefined ? ` to ${notice.updated.to.slice(0, 7)}` : ''}`
  return undefined
}

/** For tests: forget the commit this browser saw. */
export function forgetSeenUpdate(): void {
  try {
    globalThis.localStorage?.removeItem(SEEN_KEY)
  } catch {
    // Nothing kept.
  }
}
