import type { AutomationLimit } from '@openagt/scheduled-agents/plugin'
import { whyNotOn } from './accounts.js'
import { LINE } from './line.js'

/**
 * The limit (`automationLimit`): a run an automation starts by itself goes on the first account
 * under the line ({@link LINE}), each measured against its own week, or nowhere, saying of each account why not.
 */
export const usageLimit: AutomationLimit = async ({ model, accounts, usage, now, settings }) => {
  if (accounts.length === 0) return {}
  const offset = await settings.get(LINE)
  const why: string[] = []
  for (const account of accounts) {
    const reason = whyNotOn(await usage(account), { now, offset, ...(model !== undefined ? { model } : {}) })
    if (reason === undefined) return { account: account.name }
    why.push(`${account.name}: ${reason}`)
  }
  return { reason: `no account has usage left for automations (${why.join('; ')})` }
}
