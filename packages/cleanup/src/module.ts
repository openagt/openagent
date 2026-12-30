import { defineModule } from '@openagt/plugins'
import type { UiPlugin } from '@openagt/ui/plugin'
import { cleanupLifecycle } from './lifecycle.js'

/**
 * cleanup, a plugin kept per computer, which starts on (#3322): once a day it frees the disk space sessions leave behind
 * (`clean.ts`). What it deletes by itself an install or a build makes again; whole session folders, and entire sessions,
 * only once a person switches that on in its Settings entry.
 */
export default defineModule<UiPlugin>({
  name: 'cleanup',
  plugin: { scope: 'computer', label: 'Cleanup', about: 'Once a day, deletes what old sessions installed and built, to free disk space.' },
  ui: { lifecycle: cleanupLifecycle() },
})
