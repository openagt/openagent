import { ClaudeLogo, CodexLogo } from '@openagt/sessions/parts'

// The coding agents whose accounts this plugin adds, as its presses on the accounts card say them.

export const AGENTS = [
  {
    id: 'claude',
    name: 'Claude Code',
    /** What the account is, by its service: an account at claude.ai. */
    account: 'Claude',
    Logo: ClaudeLogo,
    logIn: 'Log in to Claude',
    /** What logs the computer's own CLI in, typed in a terminal: its login shows on the card by itself. */
    terminal: 'claude auth login',
    help: "Opens this computer's browser, where you sign in to that account. If the browser is signed in to another account, copy the link into a private window, and paste the code it shows back here. The login is kept on this computer alone, and its usage shows here.",
    helpNoBrowser: "Gives you a page to open in a private window, so the browser's own account stays out of it: sign in there to that account, and paste the code it shows back here. The login is kept on this computer alone, and its usage shows here.",
    remove: 'Runs no longer use it, and its login is taken off this computer.',
    adding: (name: string) => `Adding ${name}'s account: say yes in the page this computer's browser opened, signed in to ${name}'s Claude account.`,
  },
  {
    id: 'codex',
    name: 'Codex',
    account: 'Codex',
    Logo: CodexLogo,
    logIn: 'Log in to Codex',
    terminal: 'codex login',
    help: "Opens this computer's browser, where you sign in once to that account. If the browser is signed in to another account, copy the link into a private window. The login is kept on this computer alone.",
    helpNoBrowser: "Gives you a code to type at ChatGPT's page on your own device, signed in to that account: in a private window if the browser is signed in to another. If it asks, first allow device code sign-in in ChatGPT's security settings. The login is kept on this computer alone.",
    remove: 'Runs no longer use it, and its login is taken off this computer.',
    adding: (name: string) => `Adding ${name}'s account: sign in to ${name}'s ChatGPT account in the page this computer's browser opened.`,
  },
] as const

/** A coding agent, as the presses know it. */
export type Agent = (typeof AGENTS)[number]

/** An agent's list of accounts: `claude`, `codex`. */
export type AgentId = Agent['id']

/** The agent of the list `list`; none for a list the plugin does not know. */
export const agentOf = (list: string): Agent | undefined => AGENTS.find(agent => agent.id === list)
