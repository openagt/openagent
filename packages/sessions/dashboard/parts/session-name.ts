import { sessionName as named } from '../../src/browser.js'
import type { SessionMeta } from '../../src/rows/row.js'

/**
 * What every list calls a session, by
 * sessions' one rule for it (`sessionName`), so the same session never goes by two names. `undefined`
 * when the session has none of its names yet, and the list says what it has instead.
 */
export function sessionName(session: Pick<SessionMeta, 'title' | 'intent' | 'branch'>): string | undefined {
  return named({ title: session.title, prompt: session.intent }, session.branch)
}
