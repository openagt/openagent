// Where the page follows a session's events, and how each side knows the other is still there. Browser-safe.

/** Where the app streams a session's events (`ui.routes`). */
export const EVENTS_ROUTE = '/_session-events'

/** Where the page follows the session `sessionId`: of a project, or with none a session with no project; `from`, the place in its log of the first line the page holds. */
export function eventsAddress({ projectId, sessionId, from }: { projectId?: string; sessionId: string; from?: number }): string {
  return `${EVENTS_ROUTE}?${new URLSearchParams({ ...(projectId !== undefined ? { projectId } : {}), sessionId, ...(from !== undefined ? { from: String(from) } : {}) }).toString()}`
}

/** How often a stream says it is still there while its session writes nothing. */
export const STILL_EVERY_MS = 25_000

/**
 * How long a stream may say nothing before the page takes it for dropped: more than twice
 * {@link STILL_EVERY_MS}. A connection that went away without a word (a laptop that slept, a network
 * that changed, a gateway that let it go) never ends nor fails: the page waited on it for good,
 * "Working for 22m" over a session long done.
 */
export const SILENT_AT_MOST_MS = 60_000
