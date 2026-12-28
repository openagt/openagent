import { defineModule, type ModuleDefinition } from '@openagt/hooks'
import type { ScheduledAgentsPlugin } from '@openagt/scheduled-agents/plugin'
import { usageLimit, type LimitDeps } from './limit.js'

export { LINE } from './line.js'

/**
 * usage-limit, a beta plugin kept per computer: where the runs automations start by
 * themselves stop, one line for every account of this computer, drawn and dragged on the
 * Overview's usage card (`ScheduledAgentsPlugin`, and its `usage.line` in the dashboard). Off, an
 * automation starts as a person's run does, on the first account not at its limit.
 */
export function usageLimitModule(deps: LimitDeps = {}): ModuleDefinition & ScheduledAgentsPlugin {
  return defineModule<ScheduledAgentsPlugin>({
    name: 'usage-limit',
    plugin: { scope: 'computer', label: 'Usage limit', about: 'Beta. Automations stop at a line on each account’s week, which you drag on the Usage card.' },
    hooks: {},
    'scheduled-agents': { automationLimit: usageLimit(deps) },
  })
}

export default usageLimitModule()
