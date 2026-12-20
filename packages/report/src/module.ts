import { rm } from 'node:fs/promises'
import { defineModule } from '@openagt/hooks'
import { reportDir } from './staging.js'

/**
 * report, a plugin kept per person (Rom's #2768): a "Report a bug" press on the rail of every page,
 * whose panel takes a title, a text and pictures or videos of the dashboard, and posts them as an
 * issue on openagt/openagent. The press, the captures and the editor are the package's UI part
 * (`../dashboard`), the posting its server part (`./server.ts`): this module makes it a plugin, and
 * takes its own folder, where a report's files wait to be posted, off the computer with OpenAgent.
 */
export default defineModule({ name: 'report', plugin: { scope: 'person', label: 'Report a bug', about: 'Posts a bug of OpenAgent as an issue on openagt/openagent, with pictures or a video of the dashboard.' }, hooks: { 'app.uninstall': { remove: () => rm(reportDir(), { recursive: true, force: true }) } } })
