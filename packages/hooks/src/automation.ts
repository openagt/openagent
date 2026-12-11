import type { AgentAccount } from './agent.js'
import type { Settings } from './settings.js'

// What a module may hold unattended work to: a run an automation is about to start, on the
// accounts it may take. Without such a module an automation starts as a person's run does, on the
// first account that is not at its limit; with one, it starts where the module finds room, or not.

/** What an automation asks before it starts a run on its own: the run's coding agent and model, and the accounts it may take. */
export interface AutomationLimitArgs {
  /** The project's folder. */
  dir: string
  /** The coding agent the run is on: `claude-code`, `codex`. */
  agent: string
  /** The model it is on, when known. */
  model?: string
  /** The accounts it may take, in the order runs try them: none of them at a limit now. */
  accounts: readonly AgentAccount[]
  /** Epoch ms. */
  now: number
  /** OpenAgent's settings, where the module keeps its own. */
  settings: Settings
}

/** Where the run may go: on `account` (by its name), on the account runs take when none is said, or nowhere, and why. */
export type AutomationRoom = { account?: string } | { reason: string }

/** A module's limit on unattended work: asked before each run an automation starts by itself, never for one a person asked for. */
export type AutomationLimit = (args: AutomationLimitArgs) => Promise<AutomationRoom>
