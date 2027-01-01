import type { App } from '../app.js'
import type { AppChange } from '../plugin.js'

// What the page is told the moment it should read again (`GET /_rpc/changes`): the sessions of a
// project changed, or a pull request stands otherwise, which every place that shows one reads again
// together, the rows of the sessions with the session's own page. The modules say it (`AppContext.changed`).
// The page reads the list itself, as it always does; this only says when, so it reads at once
// instead of at its next poll.

/** Changes that come together are told once: a session that ends changes its card, then its record. */
const TOGETHER_MS = 200

/** Tell `send` each change the modules say, those that come together once, until the answer is called. */
export function followChanges(app: Pick<App, 'follow'>, send: (change: AppChange) => void): () => void {
  const told = new Map<string, ReturnType<typeof setTimeout>>()
  const stop = app.follow(change => {
    const key = change.kind === 'sessions' ? `sessions:${change.projectId}` : change.kind
    if (told.has(key)) return
    told.set(
      key,
      setTimeout(() => {
        told.delete(key)
        send(change)
      }, TOGETHER_MS),
    )
  })
  return () => {
    stop()
    for (const timeout of told.values()) clearTimeout(timeout)
    told.clear()
  }
}
