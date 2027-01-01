// `@openagt/scheduled-agents/plugin`: what a plugin limits automations with (#3194). Types only, so a
// plugin's module loads nothing of scheduled-agents.
import type { Settings } from '@openagt/plugins'
import type { AgentAccount, UsageWindow } from '@openagt/agent-driver'

/** What an automation asks before it starts a session on its own: the session's coding agent and model, and the accounts it may take. */
export interface AutomationLimitArgs {
  /** The project's folder. */
  dir: string
  /** The coding agent the session is on: `claude-code`, `codex`. */
  agent: string
  /** The model it is on, when known. */
  model?: string
  /** The accounts it may take, in the order sessions try them: none of them at a limit now. */
  accounts: readonly AgentAccount[]
  /**
   * How full one of them is now, as the accounts card reads it: its windows; none where its agent cannot
   * read it now. A reading may take seconds, so ask only for the accounts you need.
   */
  usage(account: AgentAccount): Promise<readonly UsageWindow[] | undefined>
  /** Epoch ms. */
  now: number
  /** OpenAgent's settings, where the plugin keeps its own. */
  settings: Settings
}

/** Where the session may go: on `account` (by its name), on the account sessions take when none is said, or nowhere, and why. */
export type AutomationRoom = { account?: string } | { reason: string }

/** A plugin's limit on automations: asked before each session an automation starts by itself, never for one a person asked for. */
export type AutomationLimit = (args: AutomationLimitArgs) => Promise<AutomationRoom>

/** The functions a plugin gives scheduled-agents (#3220): `defineModule<ScheduledAgentsPlugin>({ ..., 'scheduled-agents': { automationLimit } })`. */
export interface ScheduledAgentsPlugin {
  'scheduled-agents': {
    /**
     * Its limit on automations. Without any, an automation starts as a person's session does, on the first
     * account that is not at its limit; with one, it starts where the plugin finds room, or not.
     */
    automationLimit?: AutomationLimit
  }
}
