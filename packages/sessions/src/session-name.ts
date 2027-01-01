/**
 * What every list calls a session, one rule for all of them, so the same session never goes by two names:
 * its short name, the two to five words a small model gave it, else what the person asked, else the
 * branch it worked on, which the module that keeps its branch gives. None when the session has none of
 * these yet, and the list says what it has instead.
 */
export function sessionName(session: { title?: string | undefined; prompt?: string | undefined }, branch?: string): string | undefined {
  return session.title?.trim() || session.prompt?.trim() || branch?.trim() || undefined
}

/** The longest a name a person gives a session may be: a list shows less of it, and a paragraph is no name. */
export const MAX_SESSION_NAME = 100

/** What a person typed as a session's name, as it is kept: on one line, no longer than {@link MAX_SESSION_NAME}. Empty when it holds no word. */
export function asSessionName(typed: string): string {
  return typed.replace(/\s+/g, ' ').trim().slice(0, MAX_SESSION_NAME).trim()
}
