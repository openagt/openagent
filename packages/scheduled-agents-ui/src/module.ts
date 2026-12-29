import { defineModule } from '@openagt/plugins'
import type { UiPlugin } from '@openagt/ui/plugin'
import { schedulersLifecycle } from './lifecycle.js'

/**
 * scheduled-agents-ui, a core module (#3284): the Automations page and card of every project, and the
 * project's scheduler, which runs for as long as OpenAgent does wherever an automation is on. Each
 * automation has a switch of its own, which starts off. The scheduler itself is `@openagt/scheduled-agents`'.
 */
export default defineModule<UiPlugin>({
  name: 'scheduled-agents-ui',
  ui: { lifecycle: schedulersLifecycle() },
})
