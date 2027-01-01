import type { SessionPlugins } from '@openagt/plugins'

/**
 * What the launcher said about a session it just started, for its page until the session's record says it:
 * the record comes seconds later, and the row above the box would change under the person's eyes.
 */
export interface StartPicks {
  /** What the modules' controls picked for the session: `@openagt/sessions`'s, handed back to its page as they are. */
  options?: SessionPlugins
  publish?: string
  /** The images and files the prompt went with, by the names the dashboard kept them under (`attachments.ts`). */
  attachments?: string[]
}

/** The session this browser tab started last: what the dashboard says of it until the session's own record does. */
export interface LastStarted {
  /** Bumped at each start but a continuation: the Sessions rail's "starting…" row comes up at each. */
  tick: number
  /** What the session was asked. */
  intent: string
  /** The id the start answered (#761): the URL already points there, and this is
   *  what tells its page that a session missing from the list is starting, not gone. */
  id: string | null
  projectId: string | null
  /** When it was started. */
  at: number
  /** What the launcher said about the session as it started it. */
  picks?: StartPicks
  /** A read has had it: from then on, a read without it says it is gone. */
  listed?: true
}

export const NO_SESSION_STARTED: LastStarted = { tick: 0, intent: '', id: null, projectId: null, at: 0 }

/** A session started: in which project, with what prompt, under which id, and with what picks. */
export type OnStarted = (projectId: string, intent: string, sessionId: string, picks?: StartPicks) => void
