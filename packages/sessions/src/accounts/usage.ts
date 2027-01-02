import { accountsFor, isLimited, markFree, markLimited, notePlace, readAccounts } from './accounts.js'
import { readingHasRoom } from './recheck.js'
import { callerFromEnv } from '@openagt/team'
import type { PackagePlugins } from '@openagt/plugins'
import { agentProviders } from '../agents.js'
import type { LoginWiring } from './wiring.js'
import type { AgentAccount, AgentLogins, LoginWho, UsageWindow } from '@openagt/agent-driver'

// How full each account is, now where it can be known: the agent reads it where it can
// (`AgentProvider.accounts`: Claude Code the person's own login, Codex every login), and an account it
// cannot read says what its last session saw. An account a limit keeps out is read since the limit, and
// one whose reading has room is freed on the list: its limit went early (a bigger plan). One its
// agent refused is freed so only when the person asks to check again. One with no reading whose plan
// ended (`planEnded`) is kept out as one its agent refused, before a session is tried on it (#3249).

/** How full one account is, as `usage` answers: its windows shortest first. `at` when this is what its last session saw rather than a reading now. */
export interface AccountUsage {
  name: string
  windows: UsageWindow[]
  at?: number
  /** No reading has named it yet (added or renamed since the last, or none taken since OpenAgent started): what its last session saw stands in until one does. */
  unread?: true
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
  // One its agent refused is freed by a reading only when the person asked to check again: room in its windows says nothing of its plan, but they may have just paid.
  if (live && limited && (recheck || account.refused === undefined) && readingHasRoom(live, now)) markFree(account.name, wiring.path(logins.list))
  if (live) {
    // The order sessions take the accounts in goes by what is read here, so it is the one the card's resets say.
    const { plan } = await logins.whoIs(account, wiring.env).catch((): LoginWho => ({}))
    notePlace(account.name, live, plan, wiring.path(logins.list))
    return { name: account.name, windows: shown(live, now) }
  }
  // An agent that says nothing of how full an account holding several logins is: the person who asks to check again knows best, and the next session tries it.
  if (!live && recheck && account.limits !== undefined) markFree(account.name, wiring.path(logins.list))
  const ended = limited ? undefined : logins.planEnded?.(account, wiring.env)
  if (ended !== undefined) markLimited(account.name, undefined, now, wiring.path(logins.list), ended)
  return { name: account.name, windows: shown(account.windows ?? [], now), ...(account.windowsAt !== undefined ? { at: account.windowsAt } : {}) }
}

/**
 * How full `account` of the agent provider `agent` is now, for what starts sessions by itself: the
 * agent's own reading, which the accounts card shows. None where the agent cannot read it now (it is
 * signed out, or its service does not answer): what the account's last session saw is not said in its
 * place, as the account may have been used elsewhere since.
 */
export async function readAccountUsage(plugins: PackagePlugins, agent: string, account: AgentAccount, env: NodeJS.ProcessEnv = process.env): Promise<UsageWindow[] | undefined> {
  const logins = (await agentProviders(plugins)).find(one => one.id === agent)?.accounts
  return logins?.usage(account, env).catch(() => undefined)
}

/**
 * How full each account of each list is, in the order sessions try them: on a computer shared by a team,
 * the caller's and the shared ones. `recheck`: the person asked to check the limits again, so an
 * account a limit keeps out is read anew, no reading kept from before answering for it.
 */
export async function readUsage(wiring: LoginWiring, recheck = false): Promise<Record<string, AccountUsage[]>> {
  const all = await wiring.logins()
  const caller = callerFromEnv(wiring.env)
  const read = await Promise.all(all.map(logins => Promise.all(accountsFor(readAccounts(wiring.path(logins.list)), caller, wiring.now()).map(account => accountUsage(logins, account, wiring, recheck)))))
  return Object.fromEntries(all.map((logins, at) => [logins.list, read[at]!]))
}

/** `usage`'s answer: each list's accounts, and `reading` beside them while a newer reading is taken behind it. */
export type UsageAnswer = { [list: string]: AccountUsage[] } & { reading?: true }

/** How long a reading answers `usage` before one is taken again behind the answer: under the 30 s the launcher's menu asks again in. */
export const USAGE_FRESH_MS = 20_000

/** The last reading for each caller and when it was taken, none before the first; and the one being taken now. */
const lastReadings = new Map<string, { at: number; usage?: Record<string, AccountUsage[]>; taking?: Promise<Record<string, AccountUsage[]>> }>()

/**
 * How full each account is, as a page asks it (`usage`): the last reading at once, and a new one
 * taken behind the answer once it is {@link USAGE_FRESH_MS} old, which the next ask gets. A reading
 * runs each agent's CLI (Claude Code's `/usage` takes seconds), which held the page's call that
 * long. With no reading yet since OpenAgent started, the answer is what each account's last session
 * saw, said with when it was. `key` is the caller's: on a computer shared by a team, each person's.
 */
export async function usageNow(wiring: LoginWiring, key: string): Promise<UsageAnswer> {
  const last = lastReadings.get(key)
  const recorded = await recordedUsage(wiring)
  const shown = last?.usage === undefined ? recorded : sameAccounts(last.usage, recorded)
  // One no reading names, such as an account just added, is read at once, however fresh the last reading (#2796).
  const old = last?.usage === undefined || wiring.now() - last.at >= USAGE_FRESH_MS || Object.values(shown).some(accounts => accounts.some(account => account.unread))
  const taking = last?.taking ?? (old ? takeReading(wiring, key) : undefined)
  return taking ? ({ ...shown, reading: true } as UsageAnswer) : shown
}

/**
 * The last reading for the accounts there are now: one it does not name (added, or renamed since,
 * #2529) is what its last session saw until the next reading; one no longer there is left out.
 */
function sameAccounts(reading: Record<string, AccountUsage[]>, recorded: Record<string, AccountUsage[]>): Record<string, AccountUsage[]> {
  return Object.fromEntries(Object.entries(recorded).map(([list, now]) => [list, now.map(account => reading[list]?.find(read => read.name === account.name) ?? account)]))
}

/** Take a reading now (`readUsage`), kept as the caller's last once taken; `recheck` takes one anew, and it is kept too. */
export function takeReading(wiring: LoginWiring, key: string, recheck = false): Promise<Record<string, AccountUsage[]>> {
  const taking = readUsage(wiring, recheck)
  lastReadings.set(key, { at: 0, ...lastReadings.get(key), taking })
  const done = (usage?: Record<string, AccountUsage[]>) => {
    const last = lastReadings.get(key)
    if (last?.taking !== taking) return
    lastReadings.set(key, usage ? { at: wiring.now(), usage } : { at: last.at, ...(last.usage ? { usage: last.usage } : {}) })
  }
  taking.then(done, () => done())
  return taking
}

/** What each account's last session saw, with when it was: what is known with no reading taken, each said unread. */
async function recordedUsage(wiring: LoginWiring): Promise<Record<string, AccountUsage[]>> {
  const all = await wiring.logins()
  const caller = callerFromEnv(wiring.env)
  const now = wiring.now()
  return Object.fromEntries(
    all.map(logins => [
      logins.list,
      accountsFor(readAccounts(wiring.path(logins.list)), caller, now).map((account): AccountUsage => ({ name: account.name, windows: shown(account.windows ?? [], now), ...(account.windowsAt !== undefined ? { at: account.windowsAt } : {}), unread: true })),
    ]),
  )
}
