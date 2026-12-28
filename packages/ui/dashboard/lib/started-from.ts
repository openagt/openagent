import type { RunOptions } from '@openagt/hooks'

/**
 * What the launcher said about a run it just started, for its page until the run's record says it:
 * the record comes seconds later, and the row above the box would change under the person's eyes.
 */
export interface StartPicks {
  /** What the modules' controls picked for the run (`composer.control`). */
  options?: RunOptions
  publish?: string
  /** The images and files the prompt went with, by the names the dashboard kept them under (`attachments.ts`). */
  attachments?: string[]
}

/** The run this browser tab started last: what the dashboard says of it until the run's own record does. */
export interface StartedRun {
  /** Bumped at each start but a continuation: the Sessions rail's "starting…" row comes up at each. */
  tick: number
  /** What the run was asked. */
  intent: string
  /** The id the run's host answered (#761): the URL already points there, and this is
   *  what tells its page that a session missing from the list is starting, not gone. */
  id: string | null
  projectId: string | null
  /** When it was started. */
  at: number
  /** The host a run on one beside this computer goes to, by its name, so the live view can mark where it runs. Absent for a run here. */
  runsOn?: string
  /** What the launcher said about the run as it started it. */
  picks?: StartPicks
  /** A read has had it: from then on, a read without it says it is gone. */
  listed?: true
}

export const NO_RUN_STARTED: StartedRun = { tick: 0, intent: '', id: null, projectId: null, at: 0 }

/** A session started: in which project, with what prompt, under which id, on which host beside this computer, and with what picks. */
export type OnStarted = (projectId: string, intent: string, agentId: string, runsOn?: string, picks?: StartPicks) => void
