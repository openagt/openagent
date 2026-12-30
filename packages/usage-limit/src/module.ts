import { defineModule } from '@openagt/plugins'
import type { ScheduledAgentsPlugin } from '@openagt/scheduled-agents/plugin'
import { usageLimit } from './limit.js'

/**
 * usage-limit, a beta plugin kept per computer: where the runs automations start by
 * themselves stop, one line for every account of this computer, drawn and dragged on the
 * Overview's usage card (`ScheduledAgentsPlugin`, and its `usage.line` in the dashboard). Off, an
 * automation starts as a person's run does, on the first account not at its limit.
 */
export default defineModule<ScheduledAgentsPlugin>({
  name: 'usage-limit',
  plugin: { scope: 'computer', label: 'Usage limit', about: 'Beta. Automations stop at a line on each account’s week, which you drag on the Usage card.' },
  'scheduled-agents': { automationLimit: usageLimit },
})
