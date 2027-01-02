import { defineSetting } from '@openagt/plugins'
import { ADVICE_WORDS, leftOf, paceFor, type Advice, type CountedAccount, type Service } from '@openagt/util-ui-components/usage'

// The limits on what automations use (#3470), two of them, each switched on by itself: on how much is left, and on how
// fast it goes, by the Usage card's speedometer. All the accounts together can have them, each agent provider's together,
// and each account alone. The page and the check before a session starts both ask `roomOn`, so that they agree.

/** How much left a limit can stop automations at, in percent. */
export const LEFT_STOPS = [10, 20, 30, 40, 50] as const
/** What the speedometer can say for a limit to stop automations, the slower speed first. */
export const SPEED_STOPS = ['slow-down-a-little', 'slow-down-a-lot'] as const satisfies readonly Advice[]

export type LeftStop = (typeof LEFT_STOPS)[number]
export type SpeedStop = (typeof SPEED_STOPS)[number]

/** One limit: whether it is on, and what it stops automations at. */
export interface Limit<At> {
  on: boolean
  at: At
}

export interface Limits {
  left: Limit<LeftStop>
  speed: Limit<SpeedStop>
}

/** The lists of accounts that limits count, each an agent provider's. */
export type List = Service

/** What limits are on: all the accounts together, an agent provider's together (`claude`), or one account, by its list and its `accountKey` (`claude:own`). */
export type Scope = 'all' | List | `${List}:${string}`

/** The limits a person changed, by what they are on. */
export type SavedLimits = Readonly<Record<string, Partial<Limits>>>

/** The limits on `scope`: as saved, else on for each agent provider's accounts together, and off for the others. */
export function limitsOn(scope: Scope, saved: SavedLimits): Limits {
  const on = scope === 'claude' || scope === 'codex'
  return { left: { on, at: 20 }, speed: { on, at: 'slow-down-a-lot' }, ...saved[scope] }
}

export const isOn = ({ left, speed }: Limits): boolean => left.on || speed.on

/** What `value` says of one limit that stops at one of `stops`; `undefined` when it says none. */
function limitIn<At>(value: unknown, stops: readonly At[]): Limit<At> | undefined {
  const { on, at } = (value ?? {}) as Partial<Limit<At>>
  return typeof on === 'boolean' && stops.includes(at as At) ? { on, at: at as At } : undefined
}

/** The limits `value` says, without what is none. */
export function limitsIn(value: unknown): Partial<Limits> {
  const { left, speed } = (value ?? {}) as Partial<Record<keyof Limits, unknown>>
  const [onLeft, onSpeed] = [limitIn(left, LEFT_STOPS), limitIn(speed, SPEED_STOPS)]
  return { ...(onLeft ? { left: onLeft } : {}), ...(onSpeed ? { speed: onSpeed } : {}) }
}

export const isScope = (value: string): value is Scope => /^(all|(claude|codex)(:.+)?)$/s.test(value)

/** The limits of this computer, whoever's account it is and whoever the session is for: the ones a person changed. */
export const LIMITS = defineSetting<SavedLimits>({
  key: 'automation-usage-limit.limits',
  scope: 'computer',
  default: {},
  parse: value => (typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).flatMap(([scope, limits]) => (isScope(scope) ? [[scope, limitsIn(limits)]] : []))) : undefined),
})

/** How much is left of the accounts together, as the page says it: a whole percent. */
export const leftTogether = (accounts: readonly CountedAccount[]): number => Math.round(leftOf(accounts))

/** Which of `limits` the accounts have reached together. */
export function reachedBy(accounts: readonly CountedAccount[], { left, speed }: Limits, now: number): { left: boolean; speed: boolean } {
  if (accounts.length === 0) return { left: false, speed: false }
  const at = (advice: Advice): number => (SPEED_STOPS as readonly Advice[]).indexOf(advice)
  return { left: left.on && leftTogether(accounts) <= left.at, speed: speed.on && at(paceFor(accounts, now).advice) >= at(speed.at) }
}

/** Why automations start nothing on `accounts` together, `name` to a person, by `limits`; nothing where they may. */
function whyNot(name: string, accounts: readonly CountedAccount[], limits: Limits, now: number): string | undefined {
  if (!isOn(limits)) return undefined
  // With no telling how much is left, there is no telling what is spare.
  if (accounts.length === 0) return `the usage of ${name} could not be read`
  const reached = reachedBy(accounts, limits, now)
  if (reached.left) return `${name}: ${leftTogether(accounts)}% left, and automations stop at ${limits.left.at}% left`
  if (reached.speed) return `${name}: "${ADVICE_WORDS[paceFor(accounts, now).advice]}", and automations stop at "${ADVICE_WORDS[limits.speed.at]}"`
  return undefined
}

/** An account as the limits look at it. */
export interface LimitedAccount {
  scope: Scope
  name: string
  /** How much of it is left; none where that is not known now. */
  counted?: CountedAccount | undefined
  /** A session may start on it: nothing keeps it out, and no other one was picked. */
  free: boolean
}

/** The account automations may start a session on, by its scope, or what stops them: the limits on all the accounts together, on the agent provider's, or, on each account it has, its own. */
export type Room = { account: Scope } | { stoppedBy: 'all' | 'agent' | 'accounts'; reason: string }

/** Where automations may start a session on the agent provider of `list`, `name` to a person, given all of its accounts and, where {@link limitsOn} all is on, `every` account. */
export function roomOn({ list, name, accounts, every, saved, now }: { list: List; name: string; accounts: readonly LimitedAccount[]; every: readonly LimitedAccount[]; saved: SavedLimits; now: number }): Room {
  const counted = (of: readonly LimitedAccount[]): CountedAccount[] => of.flatMap(account => account.counted ?? [])
  const all = whyNot('all accounts together', counted(every), limitsOn('all', saved), now)
  if (all !== undefined) return { stoppedBy: 'all', reason: all }
  const agent = whyNot(name, counted(accounts), limitsOn(list, saved), now)
  if (agent !== undefined) return { stoppedBy: 'agent', reason: agent }
  const why: string[] = []
  for (const account of accounts) {
    if (!account.free) continue
    // One used up would stop a session as soon as it starts.
    const reason = account.counted?.outUntil !== undefined ? `${account.name}: used up` : whyNot(account.name, counted([account]), limitsOn(account.scope, saved), now)
    if (reason === undefined) return { account: account.scope }
    why.push(reason)
  }
  return { stoppedBy: 'accounts', reason: why.join('; ') }
}
