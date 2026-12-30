import { defineModule } from '@openagt/plugins'
import type { UiPlugin } from '@openagt/ui/plugin'
import { measuring } from './lifecycle.js'

/**
 * computer-resources, a plugin kept per computer, which starts on (#3340): how much of this computer its agents use, as a
 * card on the Overview and a page of the past months, and whether the computer is powerful enough for them. It measures
 * for as long as OpenAgent runs (`monitor.ts`), with no page open too.
 */
export default defineModule<UiPlugin>({
  name: 'computer-resources',
  plugin: { scope: 'computer', label: 'Computer resources', about: 'How much CPU and memory your agents use, and whether this computer is powerful enough to run them: a card on the Overview, and a page.' },
  ui: { lifecycle: measuring() },
})
