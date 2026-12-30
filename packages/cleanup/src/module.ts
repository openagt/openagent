import { defineModule } from '@openagt/plugins'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import type { UiPlugin } from '@openagt/ui/plugin'
import { cleanupLifecycle } from './lifecycle.js'
import { tellOnce } from './history.js'

/**
 * cleanup, a plugin kept per computer, which starts on (#3322): once a day it frees the disk space sessions leave behind
 * (`clean.ts`). What it deletes by itself an install or a build makes again; whole session folders, and entire sessions,
 * only once a person switches that on in its Settings entry. A session that goes on in a folder it cleaned is told so: every session, as
 * its folder is cleaned whatever it picked.
 */
export default defineModule<SessionPlugin & UiPlugin>({
  name: 'cleanup',
  plugin: { scope: 'computer', label: 'Cleanup', about: 'Once a day, deletes what old sessions installed and built, to free disk space.', everySession: true },
  ui: { lifecycle: cleanupLifecycle() },
  sessions: {
    async beforeAgent(ctx) {
      const text = ctx.resume ? await tellOnce(ctx.id) : undefined
      if (text !== undefined) ctx.context.push({ text })
    },
  },
})
