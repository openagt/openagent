import type { ComponentType } from 'react'
import type { UsageWindow } from '@openagt/agent-driver/browser'
import { serverPart } from '@openagt/ui/module'
import { keptOutWords, useAllAccounts } from '../accounts.js'
import { ClaudeLogo, CodexLogo } from '../logos.js'

// The coding agents' accounts with how much of each is left, for another package's page about them
// (Settings › Usage limit). The Overview's and Settings' own card of them is `AccountsCard`.

/** A coding agent's account, as {@link useCodingAgentAccounts} lists it. */
export interface CodingAgentAccount {
  /** Unique across the coding agents. */
  id: string
  /** What it is called. */
  name: string
  /** Whose it is, in words ("@brillout's"), where a teammate shares it. */
  sharedBy?: string
  /** Its coding agent's service, "Claude", and its mark. */
  agent: string
  Logo: ComponentType<{ className?: string; title?: string }>
  /** How full each of its usage windows is, shortest first; none before anything said it. */
  windows: readonly UsageWindow[]
  /** The windows are what its last session saw: its agent cannot read them now, or has not yet. */
  notReadNow?: true
  /** Why no session can take it now, in words: "limited, resets in 2 h", "refused, tried again in 1 h", "signed out". */
  out?: string
}

const AGENTS = [
  { list: 'claude', agent: 'Claude', Logo: ClaudeLogo },
  { list: 'codex', agent: 'Codex', Logo: CodexLogo },
] as const

const SESSIONS = serverPart('@openagt/sessions')

/**
 * Every account the person's sessions may take, their own and the ones teammates share with them, in
 * the order sessions try them, and when that was read (`now`, epoch ms); `undefined` until it is. The
 * person's own login is left out where the agent has no such login, as no session takes it.
 */
export function useCodingAgentAccounts(): { accounts: CodingAgentAccount[]; now: number } | undefined {
  const { views } = useAllAccounts(SESSIONS)
  if (views === undefined) return undefined
  return {
    now: Math.max(...Object.values(views).map(view => view.now)),
    accounts: AGENTS.flatMap(({ list, agent, Logo }) =>
      (views[list]?.accounts ?? [])
        .filter(account => !(account.own && account.loggedOut))
        .map((account): CodingAgentAccount => {
          const out = account.loggedOut ? 'signed out' : account.limitedUntil !== undefined ? keptOutWords({ limitedUntil: account.limitedUntil, refused: account.refused }, views[list]!.now) : undefined
          return {
            id: `${list}:${account.id}`,
            name: account.name,
            ...(account.sharedBy !== undefined ? { sharedBy: account.sharedBy } : {}),
            agent,
            Logo,
            windows: account.windows.map(({ window, percent, resetsAt }) => ({ window, percentUsed: percent, ...(resetsAt !== undefined ? { resetsAt } : {}) })),
            ...(account.asOf !== undefined ? { notReadNow: true as const } : {}),
            ...(out !== undefined ? { out } : {}),
          }
        }),
    ),
  }
}
