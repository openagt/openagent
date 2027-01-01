import { defineModule } from '@openagt/plugins'
import type { ScheduledAgentsPlugin } from '@openagt/scheduled-agents/plugin'
import { usageLimit } from './limit.js'

/**
 * usage-limit, a beta plugin kept per computer: where the sessions automations start by
 * themselves stop, one line for every account of this computer (`ScheduledAgentsPlugin`), set in
 * Settings › Usage limit. Off, an automation starts as a person's session does, on the first account not at its limit.
 */
export default defineModule<ScheduledAgentsPlugin>({
  name: 'usage-limit',
  plugin: { scope: 'computer', label: 'Usage limit', about: 'Beta. Keeps part of each account’s weekly usage for the sessions you start, by limiting automations.' },
  'scheduled-agents': { automationLimit: usageLimit },
})
