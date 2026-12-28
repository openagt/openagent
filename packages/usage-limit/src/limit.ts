import { readClaudeQuota } from '@openagt/agent-driver-claude-code'
import { accountFolder, personalCodexHome, readCodexUsage } from '@openagt/agent-driver-codex'
import type { AgentAccount, DriverQuota, DriverRateWindow } from '@openagt/agent-driver'
import type { AutomationLimit } from '@openagt/scheduled-agents/plugin'
import { accountWithRoom, readClaudeAccount, readCodexAccount } from './accounts.js'
import { LINE } from './line.js'

/** How long a reading of Claude's own quota is used again before it is read anew: a read spawns the CLI and takes seconds, and the quota moves slowly. */
export const QUOTA_KEPT_MS = 5 * 60_000

/** How the limit reads the accounts; a test gives its own. */
export interface LimitDeps {
  /** How much of Claude's own login is used, read in the project's folder. */
  claudeQuota?: (dir: string) => Promise<DriverQuota>
  /** How full a Codex account is now, read from its own home. */
  codexUsage?: (account: AgentAccount) => Promise<DriverRateWindow[]>
}

/**
 * A reading of Claude's quota made less than {@link QUOTA_KEPT_MS} ago is used again, per project
 * folder, so a run waited for starts seconds sooner. A reading that could not be made is not kept:
 * the next asks again.
 */
export function keepQuota(read: (dir: string) => Promise<DriverQuota>, now: () => number = Date.now): (dir: string) => Promise<DriverQuota> {
  const kept = new Map<string, { at: number; quota: DriverQuota }>()
  return async dir => {
    const last = kept.get(dir)
    if (last && now() - last.at < QUOTA_KEPT_MS) return last.quota
    const quota = await read(dir).catch((): DriverQuota => ({ available: false, reason: 'fetch-failed' }))
    if (quota.available) kept.set(dir, { at: now(), quota })
    else kept.delete(dir)
    return quota
  }
}

/**
 * The limit (`automationLimit`): a run an automation starts by itself goes on the first account
 * under the line ({@link LINE}), each measured against its own week, or nowhere, saying of each account why not.
 * An agent with no way to read its accounts (none but Claude Code and Codex) is not held.
 */
export function usageLimit(deps: LimitDeps = {}): AutomationLimit {
  const claudeQuota = keepQuota(deps.claudeQuota ?? (dir => readClaudeQuota({ cwd: dir })))
  const codexUsage = deps.codexUsage ?? (account => readCodexUsage({ home: account.login === undefined ? personalCodexHome() : accountFolder(account) }))
  return async ({ dir, agent, model, accounts, now, settings }) => {
    const read = agent === 'claude-code' ? readClaudeAccount(() => claudeQuota(dir)) : agent === 'codex' ? readCodexAccount(codexUsage) : undefined
    if (!read || accounts.length === 0) return {}
    return accountWithRoom(accounts, read, { now, ...(model !== undefined ? { model } : {}) }, await settings.get(LINE), agent === 'codex' ? 'Codex' : 'Claude')
  }
}
