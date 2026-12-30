import { defineModule } from '@openagt/plugins'
import type { ScheduledAgentsPlugin } from '@openagt/scheduled-agents/plugin'
import { usageLimit } from './limit.js'

/**
 * usage-limit, a beta plugin kept per computer: where the runs automations start by
 * themselves stop, one line for every account of this computer (`ScheduledAgentsPlugin`), set in
 * Settings › Usage limit. Off, an automation starts as a person's run does, on the first account not at its limit.
 */
export default defineModule<ScheduledAgentsPlugin>({
  name: 'usage-limit',
  plugin: { scope: 'computer', label: 'Usage limit', about: 'Beta. Automations stop early on each account’s week, so usage is left for the sessions you start. You set how early.' },
  'scheduled-agents': { automationLimit: usageLimit },
})
