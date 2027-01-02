import type { AutomationLimit } from '@openagt/automations/plugin'
import type { UsageWindow } from '@openagt/agent-driver'
import { accountKey } from '@openagt/sessions/browser'
import { countedAccount } from '@openagt/util-ui-components/usage'
import { LIMITS, isOn, limitsOn, roomOn, type LimitedAccount, type List } from './limits.js'

/** The agent providers whose accounts limits count. */
const AGENTS: Readonly<Record<string, { list: List; name: string }>> = { 'claude-code': { list: 'claude', name: 'Claude' }, codex: { list: 'codex', name: 'Codex' } }

/**
 * An account's windows for a session on `model`: its week is as full as that model's own week, where that
 * is the fuller one (`seven_day_opus`), as the session stops at either (#1619).
 */
function forModel(windows: readonly UsageWindow[], model: string | undefined): readonly UsageWindow[] {
  const own = windows.find(({ window }) => {
    const name = /^seven_day_(.+)$/.exec(window)?.[1]
    return name !== undefined && model?.toLowerCase().includes(name)
  })
  return own === undefined ? windows : windows.map(window => (window.window === 'seven_day' && own.percentUsed > window.percentUsed ? { ...window, percentUsed: own.percentUsed } : window))
}

/**
 * The limits on automations (`automationLimit`): a session an automation starts by itself goes on the first
 * account they leave room on, or nowhere, saying why. How full an account is takes seconds to read, so other
 * agent providers' are read only where all the accounts together have a limit.
 */
export const automationLimit: AutomationLimit = async ({ agent, model, accounts: free, everyAccount, now, settings }) => {
  const on = AGENTS[agent]
  if (on === undefined || free.length === 0) return {}
  const saved = await settings.get(LIMITS)
  const all = isOn(limitsOn('all', saved))
  const every = await Promise.all(
    (await everyAccount()).flatMap(one => {
      const its = AGENTS[one.agent]
      return its !== undefined && (all || its === on) ? [read(its.list, one.account.name, one)] : []
    }),
  )
  const accounts = every.filter(({ list }) => list === on.list)
  const room = roomOn({ ...on, accounts, every, saved, now })
  return 'reason' in room ? { reason: room.reason } : { account: accounts.find(({ scope }) => scope === room.account)!.name }

  async function read(list: List, name: string, { account, usage }: Pick<Awaited<ReturnType<typeof everyAccount>>[number], 'account' | 'usage'>): Promise<LimitedAccount & { list: List }> {
    const windows = await usage()
    return {
      list,
      scope: `${list}:${accountKey({ own: account.login === undefined, added: account.added, name })}`,
      name,
      free: list === on!.list && free.some(one => one.name === name),
      counted: windows && countedAccount(list, { ...account, windows: list === on!.list ? forModel(windows, model) : windows }, now),
    }
  }
}
