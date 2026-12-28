/**
 * Serialize what is done to one session from outside its agent, by its key.
 *
 * Two presses on the same session (Delete twice, a module's press that says a line to it as it is
 * deleted) each act on its checkout and its record. Unserialized they raced: the loser said why
 * about a state the other had just changed. Run one at a time, whichever comes second finds what
 * the first left and acts on that. Every one is served in one process (the dashboard's), so a lock
 * in memory is the whole fix between them.
 *
 * It does NOT coordinate with the session's own process, which reclaims the checkout itself as the
 * session ends. What keeps those two apart is that a Delete wants the session ended, and that the
 * process's own reclaim refuses a checkout it cannot take cleanly.
 *
 * A waiter chains on the predecessor's *settlement* (a failed delete must not skip the one waiting
 * behind it), and each caller still gets its own outcome, or failure, back untouched.
 */
const chains = new Map<string, Promise<unknown>>()

/** Run `fn` once every earlier one under `key` has settled. */
export async function oneAtATime<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const earlier = chains.get(key) ?? Promise.resolve()
  const own = earlier.then(fn, fn)
  // What the next waiter chains on: settlement, never rejection, so one failure does not poison every later one of the key.
  const settled = own.then(
    () => {},
    () => {},
  )
  chains.set(key, settled)
  try {
    return await own
  } finally {
    if (chains.get(key) === settled) chains.delete(key)
  }
}
