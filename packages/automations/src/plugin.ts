// `@openagt/automations/plugin`: what a plugin limits automations with (#3194). Types only, so a
// plugin's module loads nothing of automations.
import type { Settings } from '@openagt/plugins'
import type { AgentAccount, UsageWindow } from '@openagt/agent-driver'

/** An account beside the ones a session may take: its agent provider, and how full it is now, read as {@link AutomationLimitArgs.usage} reads one. */
export interface AutomationAccount {
  /** `claude-code`, `codex`. */
  agent: string
  account: AgentAccount
  usage(): Promise<readonly UsageWindow[] | undefined>
}

/** What an automation asks before it starts a session on its own: the session's agent provider and model, and the accounts it may take. */
export interface AutomationLimitArgs {
  /** The project's folder. */
  dir: string
  /** The agent provider the session is on: `claude-code`, `codex`. */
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
  /**
   * Every account the session's person may use, of every agent provider that keeps a list of them: the ones at
   * a limit too, and the ones left out where a person picked one for the automation. For a limit on several together.
   */
  everyAccount(): Promise<readonly AutomationAccount[]>
  /** Epoch ms. */
  now: number
  /** OpenAgent's settings, where the plugin keeps its own. */
  settings: Settings
}

/** Where the session may go: on `account` (by its name), on the account sessions take when none is said, or nowhere, and why. */
export type AutomationRoom = { account?: string } | { reason: string }

/**
 * A plugin's limit on automations: asked before each session an automation starts by itself, never for one a person asked
 * for, by hand or in their own words to the agent, such as a comment on GitHub.
 */
export type AutomationLimit = (args: AutomationLimitArgs) => Promise<AutomationRoom>

/** The functions a plugin gives automations (#3220): `defineModule<AutomationsPlugin>({ ..., automations: { automationLimit } })`. */
export interface AutomationsPlugin {
  automations: {
    /**
     * Its limit on automations. Without any, an automation starts as a person's session does, on the first
     * account that is not at its limit; with one, it starts where the plugin finds room, or not.
     */
    automationLimit?: AutomationLimit
  }
}
