import type { Hooks } from '@openagt/hooks'
import { errorMessage } from '@openagt/git-branches'
import { automationLimit, type AutomationLimitArgs, type AutomationRoom } from './plugin.js'

/**
 * Where a run an automation starts by itself may go, as the limit of every plugin on (`automationLimit`)
 * answers, in the distribution's order: the first that holds it back says why, else the first account
 * one names; with none, wherever runs go. One that throws holds it back: the run may be past its line.
 */
export async function automationRoom(hooks: Hooks, args: Omit<AutomationLimitArgs, 'settings'>): Promise<AutomationRoom> {
  let account: string | undefined
  for (const { module, value: limit } of await hooks.added(automationLimit)) {
    try {
      const room = await limit({ ...args, settings: hooks.settings })
      if ('reason' in room) return room
      account ??= room.account
    } catch (error) {
      hooks.report(module, 'automation limit', error)
      return { reason: `${module} could not tell: ${errorMessage(error)}` }
    }
  }
  return account !== undefined ? { account } : {}
}
