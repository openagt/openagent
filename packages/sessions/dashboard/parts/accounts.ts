import type { ComponentType } from 'react'
import { serverPart } from '@openagt/ui/module'
import { countedAccount, type CountedAccount } from '@openagt/util-ui-components/usage'
import { accountKey } from '../../src/accounts/account-key.js'
import { keptOutWords, useAllAccounts } from '../accounts.js'
import { ClaudeLogo, CodexLogo } from '../logos.js'

// The agent providers' accounts with how much of each is left, for another package's page about them
// (Settings › Automation usage limit). The Overview's and Settings' own card of them is `AccountsCard`.

/** An agent provider's account, as {@link useAgentProviderAccounts} lists it. */
export interface AgentProviderAccount {
  /** Unique across the agent providers, and the same once it is renamed: its list, a colon, its `accountKey`. */
  id: string
  /** The list it is on, its agent provider's. */
  list: 'claude' | 'codex'
  /** What it is called. */
  name: string
  /** Whose it is, in words ("@brillout's"), where a teammate shares it. */
  sharedBy?: string
  /** Its agent provider's service, "Claude", and its mark. */
  agent: string
  Logo: ComponentType<{ className?: string; title?: string }>
  /** How much of it is left, as it counts beside others; none while it is signed out or refused, or where its agent cannot read it now: what its last session saw says nothing of now. */
  counted?: CountedAccount
  /** Why no session can take it now, in words: "limited, resets in 2 h", "refused, next try in 1 h", "signed out". */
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
export function useAgentProviderAccounts(): { accounts: AgentProviderAccount[]; now: number } | undefined {
  const { views } = useAllAccounts(SESSIONS)
  if (views === undefined) return undefined
  return {
    now: Math.max(...Object.values(views).map(view => view.now)),
    accounts: AGENTS.flatMap(({ list, agent, Logo }) =>
      (views[list]?.accounts ?? [])
        .filter(account => !(account.own && account.signedOut))
        .map((account): AgentProviderAccount => {
          const { now } = views[list]!
          const counted = account.signedOut || account.asOf !== undefined ? undefined : countedAccount(list, { ...account, windows: account.windows.map(({ window, percent, resetsAt }) => ({ window, percentUsed: percent, ...(resetsAt !== undefined ? { resetsAt } : {}) })) }, now)
          const out = account.signedOut ? 'signed out' : account.limitedUntil !== undefined ? keptOutWords({ limitedUntil: account.limitedUntil, refused: account.refused }, now) : undefined
          return {
            id: `${list}:${accountKey({ own: account.own, added: account.added, name: account.id })}`,
            list,
            name: account.name,
            ...(account.sharedBy !== undefined ? { sharedBy: account.sharedBy } : {}),
            agent,
            Logo,
            ...(counted !== undefined ? { counted } : {}),
            ...(out !== undefined ? { out } : {}),
          }
        }),
    ),
  }
}
