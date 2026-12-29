import { rm } from 'node:fs/promises'
import { defineModule } from '@openagt/plugins'
import type { UiPlugin } from '@openagt/ui/plugin'
import { reportBugDir } from './staging.js'

/**
 * report-bug, a plugin kept per person (Rom's #2768): a "Report a bug" press on the rail of every page,
 * whose panel takes a title, a text and pictures or videos of the dashboard, and posts them as an
 * issue on openagt/openagent. The press, the captures and the editor are the package's UI part
 * (`../dashboard`), the posting its server part (`./server.ts`): this module makes it a plugin, and
 * takes its own folder, where a report's files wait to be posted, off the computer with OpenAgent.
 */
export default defineModule<UiPlugin>({
  name: 'report-bug',
  plugin: { scope: 'person', label: 'Report a bug', about: 'Reports a bug in OpenAgent as an issue on openagt/openagent, with pictures or a video of the dashboard.' },
  ui: { uninstall: { remove: () => rm(reportBugDir(), { recursive: true, force: true }) } },
})
