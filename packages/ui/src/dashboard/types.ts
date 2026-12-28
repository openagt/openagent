import type { RunOptions } from '@openagt/hooks'

import type { PublishPick } from '../publish-levels.js'

// The dashboard's request/result vocabulary (#345/#396/#475): the shapes the Start / Add /
// Preview RPCs speak. They live here, on neither the HTTP server nor the RPC mount, so both —
// plus the RPCs themselves — depend on this leaf rather than on each other.

/** The outcome of deleting a session — its records and worktree (#1032). */
export type DeleteAgentResult = { ok: true } | { ok: false; error: string }

/**
 * The project a folder `openagent` was started in is, on the dashboard's list: the listed project
 * holding the folder, or the folder, added now. `id` always opens its page; `address` is the one
 * the page writes (`src/project-address.ts`).
 */
export interface StartedProject {
  id: string
  path: string
  added: boolean
  address: string
}

/** The {@link StartedProject}, or why the folder could not be added. */
export type StartedInResult = ({ ok: true } & StartedProject) | { ok: false; error: string }

/**
 * What a Start carries besides its prompt: the person's picks, handed to the sessions as the run
 * options, each module's slice (#2394, decision 12). Absent leaves each to the run's own default.
 */
export interface StartAgentOptions {
  /**
   * The run's options as the controls under the message box picked them (`composer.control`): one
   * slice per module, each read by its module's steps, which refuse a slice that is not what they
   * take. What is picked here goes over the picks below.
   */
  options?: RunOptions
  /** The images the prompt goes with, by the names they were kept under (`composer.attachments`): the agent looks at them with it. */
  images?: string[]
  /** The files the prompt goes with, by the names they were kept under (`composer.attachments`): the agent is told where each is. */
  files?: string[]
  /** The person's saved pick of how far the run takes its work when the agent finishes. Absent, none is saved: the daemon starts the run at `commit`. A saved pick the project is not offered is held to the furthest the project goes with no pull request. */
  publish?: PublishPick
  /**
   * The run's name, as whoever starts it knows it already (a ticket's Start work: the ticket's
   * title): the run goes by it, and no small model is asked for one. Absent, the run is named the
   * usual way.
   */
  title?: string
}

/** The outcome of a Start attempt (#345): the id of the run it began, or why there is none. */
export type StartAgentResult = { ok: true; agentId: string } | { ok: false; error: string }

