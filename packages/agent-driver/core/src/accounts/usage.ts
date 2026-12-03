import { accountsFor, isLimited, markFree, readAccounts } from './accounts.js'
import { readingHasRoom } from './recheck.js'
import { callerFromEnv } from '@openagt/hooks'
import type { LoginWiring } from './wiring.js'
import type { AgentAccount, AgentLogins, UsageWindow } from '@openagt/hooks'

// How full each account is, now where it can be known: the agent reads it where it can
// (`RunAgent.accounts`: Claude Code the person's own login, Codex every login), and an account it
// cannot read says what its last run saw. An account a limit keeps out is read since the limit, and
// one whose reading has room is freed on the list: its limit went early (a bigger plan).

/** How full one account is, as `usage` answers: its windows shortest first. `at` when this is what its last run saw rather than a reading now. */
export interface AccountUsage {
  name: string
  windows: UsageWindow[]
  at?: number
}

/** The windows a person reads, shortest first; one gone past its reset is empty again. */
function shown(windows: readonly UsageWindow[], now: number): UsageWindow[] {
  const order = ['five_hour', 'seven_day', 'thirty_day']
  return windows
    .filter(window => order.includes(window.window))
    .map(window => (window.resetsAt !== undefined && window.resetsAt <= now ? { ...window, percentUsed: 0 } : window))
    .sort((a, b) => order.indexOf(a.window) - order.indexOf(b.window))
}

async function accountUsage(logins: AgentLogins, account: AgentAccount, wiring: LoginWiring, recheck: boolean): Promise<AccountUsage> {
  const asked = wiring.now()
  const limited = isLimited(account, asked)
  // One a limit keeps out is read since its limit, or anew when the person asked to check again.
  const since = !limited ? undefined : recheck ? asked : (account.limitedAt ?? asked)
  const live = await logins.usage(account, wiring.env, since).catch(() => undefined)
  const now = wiring.now()
  if (live && limited && readingHasRoom(live, now)) markFree(account.name, wiring.path(logins.list))
  if (live) return { name: account.name, windows: shown(live, now) }
  return { name: account.name, windows: shown(account.windows ?? [], now), ...(account.windowsAt !== undefined ? { at: account.windowsAt } : {}) }
}

/**
 * How full each account of each list is, in the order runs try them: on a machine shared by a team,
 * the caller's and the shared ones. `recheck`: the person asked to check the limits again, so an
 * account a limit keeps out is read anew, no reading kept from before answering for it.
 */
export async function readUsage(wiring: LoginWiring, recheck = false): Promise<Record<string, AccountUsage[]>> {
  const all = await wiring.logins()
  const caller = callerFromEnv(wiring.env)
  const read = await Promise.all(all.map(logins => Promise.all(accountsFor(readAccounts(wiring.path(logins.list)), caller).map(account => accountUsage(logins, account, wiring, recheck)))))
  return Object.fromEntries(all.map((logins, at) => [logins.list, read[at]!]))
}
