import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentAccount, AgentLogins, TeamCaller } from '@openagt/hooks'
import { accountsFor, accountsPath, isLimited, readAccounts, withLogin } from '../accounts/accounts.js'
import { codingAgent } from '../agents.js'
import { parseDiary, type AnyDiaryLine } from '../record.js'
import { findRun, runFiles } from '../record-store.js'
import { folderOf, liveCard } from '../reads/run-reads.js'
import { logDiaryFile } from '../session-log.js'
import { liveDir } from './live-card.js'

// A run its coding agent's usage limit stopped (`claude-code exited (1)` at "You've hit your
// 5-hour limit"): its page said the failure and nothing more, and sat there for nine hours, the
// way on being a message the person had to write ("you were stopped by the limit; it has reset,
// continue"). The agent said which window stopped it and when that window resets, in the quota
// reading it gave just before it exited; that is read here, with whether an account of the
// machine's has room now, so the page can say when the run can go on and go on at one press.

/** What a run its usage limit stopped is told when it goes on: the conversation is there, the turn is not finished. */
export const LIMIT_GO_ON = 'A usage limit stopped your last turn before it was done. There is room again now: continue from where you stopped.'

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

/** How much of the diary's end is read: its last turn's end, many times over, and never the megabytes a long session has. */
const DIARY_TAIL_BYTES = 256 * 1024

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

/** The last `bytes` of a file, from its first whole line; `undefined` when it cannot be read. */
async function fileTail(path: string, bytes: number): Promise<string | undefined> {
  const file = await open(path, 'r').catch(() => undefined)
  if (!file) return undefined
  try {
    const { size } = await file.stat()
    const from = Math.max(0, size - bytes)
    const buffer = Buffer.alloc(size - from)
    await file.read(buffer, 0, buffer.length, from)
    const text = buffer.toString('utf8')
    return from === 0 ? text : text.slice(text.indexOf('\n') + 1)
  } finally {
    await file.close()
  }
}

/** Whether an account has room now, as far as this computer knows: not kept out until a limit frees, and no window it last said is used up. */
export function hasRoom(account: AgentAccount, now: number): boolean {
  return !isLimited(account, now) && !(account.windows ?? []).some(window => (window.percentUsed ?? 0) >= 100 && window.resetsAt > now)
}

/**
 * The account a run stopped at its limit can go on on now: one with room, of the accounts its runs
 * may take. Only where there are two or more: with one, the account that stopped it is the one
 * there is, and it has room once its window resets (the turn that hit it marks the others).
 */
export function accountWithRoom(logins: Pick<AgentLogins, 'list' | 'ownLoginThere' | 'addedLoginThere'>, now: number, caller?: TeamCaller, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const accounts = withLogin(accountsFor(readAccounts(accountsPath(logins.list, env)), caller), logins.ownLoginThere(env), account => logins.addedLoginThere?.(account, env) !== false)
  if (accounts.length < 2) return undefined
  return accounts.find(account => hasRoom(account, now))?.name
}

/**
 * The account of its agent's the run `id` is on, by name, where it runs on two or more: its live
 * card's while it has its checkout (a turn moved on by a limit says it there at once), else its record's.
 */
export async function runAccountOf(root: string, id: string): Promise<string | undefined> {
  const folder = await folderOf(root, id).catch(() => undefined)
  const live = folder ? await liveCard(folder.path, id).catch(() => undefined) : undefined
  return live?.account ?? (await findRun(root, id).catch(() => undefined))?.account
}

/** What {@link limitStopOf} reads with: swapped in tests. */
export interface LimitStopDeps {
  now?: () => number
  /** The coding agent's accounts, by the driver's id; none for an agent with no list. */
  logins?: (driver: string | undefined) => Promise<Pick<AgentLogins, 'list' | 'service' | 'ownLoginThere' | 'addedLoginThere'> | undefined>
  caller?: TeamCaller
  /** The environment the accounts file is found by. */
  env?: NodeJS.ProcessEnv
}

/** The run `id` of the project at `root`, when its usage limit stopped it and nothing came after; none otherwise. */
export async function limitStopOf(root: string, id: string, deps: LimitStopDeps = {}): Promise<LimitStop | undefined> {
  const card = await findRun(root, id).catch(() => undefined)
  if (card?.status !== 'failed') return undefined
  // The diary in the run's checkout while it has one (a dirty one stays), else its record's.
  const folder = await folderOf(root, id).catch(() => undefined)
  const diary = folder ? join(liveDir(folder.path), logDiaryFile(id)) : (await runFiles(root, id).catch(() => undefined))?.diary
  const text = diary === undefined ? undefined : await fileTail(diary, DIARY_TAIL_BYTES)
  const stop = text === undefined ? undefined : limitStopIn(parseDiary(text))
  if (!stop) return undefined
  const now = (deps.now ?? Date.now)()
  const logins = await (deps.logins ?? (async driver => (await codingAgent(driver).catch(() => undefined))?.accounts))(card.driver).catch(() => undefined)
  const roomOn = logins ? accountWithRoom(logins, now, deps.caller, deps.env) : undefined
  return { ...stop, ...(logins ? { agent: logins.service } : {}), ...(roomOn !== undefined ? { roomOn } : {}) }
}
