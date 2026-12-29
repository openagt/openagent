import { onPrMoved } from '@openagt/github'

// The reads a page asks first and that are slow when what is under them went cold (the modules'
// word on what waits on the person: `onWaiting`, `onAttention`). After half a minute with no page
// asking, a pull request list or an account read behind them is read again, and a page opened then
// waited for all of it: its first batch took 0.7 s on an idle daemon, 1.4 to 2 s on a busy one,
// against 0.2 s warm. Such a read is always read anew, and its caller has the fresh answer when it
// comes within a moment; when it does not, the last answer stands in, and the page's next poll has
// the fresh one. A change made here (a press, a message) drops every kept answer: what a person
// just did is never answered by what was read before it. So does a change the pages are told of
// (`/_rpc/changes`: a run's row moved, a pull request opened or merged): the read a page makes on
// it is answered fresh. Answered by the kept one, "Waiting on human" said a request the session's own
// page already said was opened or merged only at the page's next poll, 15 s later.

/** How long a caller waits for the fresh answer before the kept one stands in. */
export const FRESH_WAIT_MS = 150

/** How old a kept answer may be and still stand in: one from longer ago is waited for anew. */
export const KEPT_MOST_MS = 10 * 60_000

interface Kept {
  value?: { of: unknown; at: number; change: number }
  /** The read on its way, and how many changes had been made when it was asked: one asked before a change answers nobody after it. */
  reading?: { answer: Promise<unknown>; change: number }
}

const kept = new Map<string, Kept>()

/** How many changes were made here: an answer read before the last one is not kept. */
let changes = 0

/** Something changed, here or as the pages are told: no answer read before it stands in for a fresh one. */
export function somethingChanged(): void {
  changes++
}

// A pull request that moved too, whether or not a page is open to be told of it.
onPrMoved(somethingChanged)

/** Forget every kept answer (for tests). */
export function forgetKept(): void {
  kept.clear()
}

/**
 * Read `key` anew with `read`, one read at a time: the fresh answer when it comes within
 * {@link FRESH_WAIT_MS}, else the last one, when there is one read since the last change and within
 * {@link KEPT_MOST_MS}. A read that fails falls back to the kept answer the same way, and fails
 * with none.
 */
export async function keptRead<T>(key: string, read: () => Promise<T>, now: () => number = Date.now): Promise<T> {
  const entry = kept.get(key) ?? {}
  kept.set(key, entry)
  const asked = changes
  if (entry.reading?.change !== asked) {
    const answer = read().then(value => {
      // Read before a change made meanwhile: it answers its callers, but is not kept.
      if (changes === asked) entry.value = { of: value, at: now(), change: asked }
      return value
    })
    const mine = { answer, change: asked }
    entry.reading = mine
    void answer.finally(() => {
      if (entry.reading === mine) delete entry.reading
    }).catch(() => {})
  }
  const reading = entry.reading.answer as Promise<T>
  const last = entry.value
  if (!last || last.change !== changes || now() - last.at > KEPT_MOST_MS) return reading
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<{ kept: true }>(resolve => {
    timer = setTimeout(() => resolve({ kept: true }), FRESH_WAIT_MS)
  })
  try {
    const first = await Promise.race([reading.then(value => ({ value }), () => ({ kept: true as const })), late])
    return 'value' in first ? first.value : (last.of as T)
  } finally {
    clearTimeout(timer)
  }
}
