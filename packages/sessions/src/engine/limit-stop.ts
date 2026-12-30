import type { PackagePlugins } from '@openagt/plugins'
import type { TeamCaller } from '@openagt/team'
import type { AgentAccount, AgentLogins } from '@openagt/agent-driver'
import type { AnyDiaryLine } from '../record.js'
import { isLimited } from '../accounts/accounts.js'
import { accountsOf, sessionAccounts } from '../accounts/given.js'
import type { SessionAccounts } from '../plugin.js'
import { codingAgent } from '../agents.js'
import { findRun } from '../record-store.js'
import { diaryEnd } from './diary-end.js'

// A run its coding agent's usage limit stopped (`claude-code exited (1)` at "You've hit your
// 5-hour limit"): its page said the failure and nothing more, and sat there for nine hours, the
// way on being a message the person had to write ("you were stopped by the limit; it has reset,
// continue"). The agent said which window stopped it and when that window resets, in the quota
// reading it gave just before it exited; that is read here, with whether an account of the
// machine's has room now, so the page can say when the run can go on and go on at one press.

/** A run its usage limit stopped: the window that did, when it resets, and the account with room now, where the machine has one. */
export interface LimitStop {
  /** The quota window that stopped it, as the agent names it: `five_hour`, `seven_day`. */
  window: string
  /** When that window resets, epoch milliseconds. */
  resetsAt: number
  /** The coding agent's service, as a person reads it: `Claude`. */
  agent?: string
  /** Another account of the agent's on this computer with room now: the run goes on there at once. */
  roomOn?: string
}


/**
 * Whether the diary's last turn was stopped by a usage limit, and which: the turn ended failed,
 * and the last quota reading in it said the window was used up. A later turn (a message after it)
 * or a turn that ended any other way is no stop.
 */
export function limitStopIn(lines: readonly AnyDiaryLine[]): { window: string; resetsAt: number } | undefined {
  let ended = false
  for (let at = lines.length - 1; at >= 0; at--) {
    const line = lines[at]!
    if (line.kind === 'start') return undefined
    if (!ended) {
      if (line.kind !== 'ended') continue
      if (line['status'] !== 'failed') return undefined
      ended = true
      continue
    }
    if (line.kind !== 'rate-limit') continue
    const limit = line['limit'] as { status?: unknown; window?: unknown; resetsAt?: unknown } | undefined
    if (limit?.status !== 'rejected' || typeof limit.window !== 'string' || typeof limit.resetsAt !== 'number') return undefined
    return { window: limit.window, resetsAt: limit.resetsAt }
  }
  return undefined
}

/** Whether an account has room now, as far as this computer knows: not kept out until a limit frees, and no window it last said is used up. */
export function hasRoom(account: AgentAccount, now: number): boolean {
  return !isLimited(account, now) && !(account.windows ?? []).some(window => (window.percentUsed ?? 0) >= 100 && window.resetsAt > now)
}

/**
 * The account a run stopped at its limit can go on on now: one with room, of the accounts its runs
 * may take ({@link accountsOf}), with a login here. Only where there are two or more: with one, the
 * account that stopped it is the one there is, and it has room once its window resets (the turn
 * that hit it marks the others).
 */
export function accountWithRoom(given: SessionAccounts | undefined, logins: Pick<AgentLogins, 'list' | 'ownLoginThere' | 'addedLoginThere'>, now: number, caller?: TeamCaller, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const accounts = accountsOf(given, logins.list, caller, env).filter(account => (account.login === undefined ? logins.ownLoginThere(env) : logins.addedLoginThere?.(account, env) !== false))
  if (accounts.length < 2) return undefined
  return accounts.find(account => hasRoom(account, now))?.name
}

/** What {@link limitStopOf} reads with. */
export interface LimitStopDeps {
  now?: () => number
  caller?: TeamCaller
  /** The environment the accounts file is found by. */
  env?: NodeJS.ProcessEnv
}

/** The run `id` of the project at `root`, when its usage limit stopped it and nothing came after; none otherwise. Its accounts are those of its coding agent, one of `plugins`'. */
export async function limitStopOf(plugins: PackagePlugins, root: string, id: string, deps: LimitStopDeps = {}): Promise<LimitStop | undefined> {
  const card = await findRun(root, id).catch(() => undefined)
  if (card?.status !== 'failed') return undefined
  const lines = await diaryEnd(root, id)
  const stop = lines === undefined ? undefined : limitStopIn(lines)
  if (!stop) return undefined
  const now = (deps.now ?? Date.now)()
  const logins = (await codingAgent(plugins, card.driver).catch(() => undefined))?.accounts
  const roomOn = logins ? accountWithRoom(await sessionAccounts(plugins), logins, now, deps.caller, deps.env) : undefined
  return { ...stop, ...(logins ? { agent: logins.service } : {}), ...(roomOn !== undefined ? { roomOn } : {}) }
}
