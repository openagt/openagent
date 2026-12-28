import type { Hooks } from '@openagt/hooks'
import { errorMessage } from '@openagt/git-branches'
import type { AutomationLimitArgs, AutomationRoom, ScheduledAgentsPlugin } from './plugin.js'

/**
 * Where a run an automation starts by itself may go, as the limit of every plugin on (`ScheduledAgentsPlugin`)
 * answers, in the distribution's order: the first that holds it back says why, else the first account
 * one names; with none, wherever runs go. One that throws holds it back: the run may be past its line.
 */
export async function automationRoom(hooks: Hooks, args: Omit<AutomationLimitArgs, 'settings'>): Promise<AutomationRoom> {
  let account: string | undefined
  for (const module of await hooks.on<ScheduledAgentsPlugin>()) {
    try {
      const room = (await module['scheduled-agents']?.automationLimit?.({ ...args, settings: hooks.settings })) ?? {}
      if ('reason' in room) return room
      account ??= room.account
    } catch (error) {
      hooks.report(module.name, 'scheduled-agents.automationLimit', error)
      return { reason: `${module.name} could not tell: ${errorMessage(error)}` }
    }
  }
  return account !== undefined ? { account } : {}
}
