// Where a session's live screen is watched and acted on (`screen-route.ts`). Browser-safe.

/** Where the app passes a screen's calls on (`ui.routes`). */
export const SCREEN_ROUTE = '/_screen'

/** The two calls a screen takes: what it shows, and what the person did on it. */
export type ScreenCall = 'stream' | 'input'

/** Where the page makes `call` to the live screen of the session `sessionId`, of a project or with none (`SESSIONS_ID`). */
export function screenAddress(call: ScreenCall, projectId: string, sessionId: string): string {
  return `${SCREEN_ROUTE}/${call}?project=${encodeURIComponent(projectId)}&session=${encodeURIComponent(sessionId)}`
}
