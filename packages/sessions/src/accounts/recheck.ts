import type { AgentAccount, AgentLogins, UsageWindow } from '@openagt/agent-driver'
import { isLimited, markFree } from './accounts.js'

// An account a limit stopped is kept out until the time the limit said it frees. A limit can go
// before then: the person moves to a bigger plan, or the service lifts it. So before an account is
// passed over for its limit, its agent is asked how full it is now: a reading taken since the
// limit, with room in every window, frees it on the list.

/** Whether a reading has room: it says at least one window, and none of them used up and not reset by `now`. A single model's own week (`seven_day_opus`) is left out: the account's other models run on. */
export function readingHasRoom(windows: readonly UsageWindow[], now: number): boolean {
  const account = windows.filter(window => !window.window.startsWith('seven_day_'))
  return account.length > 0 && !account.some(window => window.percentUsed >= 100 && (window.resetsAt === undefined || window.resetsAt > now))
}

/**
 * Whether `account` is still at its limit, as its agent says now. One whose reading since the
 * limit has room is freed on the list at `path`; with no reading (the agent cannot read it now, or
 * refused) the limit stands. One its agent refused stays out until its time is up: room in its
 * windows says nothing of its plan.
 */
export async function stillLimited(account: AgentAccount, logins: Pick<AgentLogins, 'usage'>, env: NodeJS.ProcessEnv, now: number, path: string): Promise<boolean> {
  if (!isLimited(account, now)) return false
  if (account.refused !== undefined) return true
  const windows = await logins.usage(account, env, account.limitedAt ?? now).catch(() => undefined)
  if (windows === undefined || !readingHasRoom(windows, now)) return true
  markFree(account.name, path)
  return false
}

/**
 * The first account of `order` free now. The ones a limit keeps out before it are asked of their
 * agent first, all at once, and the first of them with room again is taken.
 */
export async function firstFree(order: readonly AgentAccount[], stillOut: (account: AgentAccount) => Promise<boolean>, now: number): Promise<AgentAccount | undefined> {
  const free = order.findIndex(account => !isLimited(account, now))
  const before = free === -1 ? order : order.slice(0, free)
  const out = await Promise.all(before.map(stillOut))
  return before.find((_, at) => !out[at]) ?? (free === -1 ? undefined : order[free])
}
