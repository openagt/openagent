import { defineModule } from '@openagt/plugins'
import type { AutomationsPlugin } from '@openagt/automations/plugin'
import { automationLimit } from './limit.js'

/**
 * automation-usage-limit, a beta plugin kept per computer: what the sessions automations start by
 * themselves stop at, by how much is left of this computer's accounts and how fast it goes (`AutomationsPlugin`), set in
 * Settings › Automation usage limit. Off, an automation starts as a person's session does, on the first account not at its limit.
 */
export default defineModule<AutomationsPlugin>({
  name: 'automation-usage-limit',
  plugin: { scope: 'computer', label: 'Automation usage limit', about: 'Beta. Keeps usage of your accounts for the sessions you start, by limiting automations.' },
  automations: { automationLimit },
})
