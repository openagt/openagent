import { defineModule } from '@openagt/plugins'
import { PROJECTS, givenFolder } from '@openagt/projects'
import type { UiPlugin } from '@openagt/ui/plugin'
import { noProjectYet } from './attention.js'
import { notActivated } from './not-activated.js'

/**
 * projects, the module (#2394): the list of projects on this computer and what changes it, a
 * project added (by its folder, by its repository's address, or from the folder `openagent` was
 * typed in) and removed, each module cleaning up its own data. Its server part (`server.ts`) is what
 * the dashboard's picker, Add project, Remove project and Settings › Repos call.
 */
export default defineModule<UiPlugin>({
  name: 'projects-ui',
  ui: {
    lifecycle: {
      folderGiven: (folder, app) => givenFolder(app.settings, folder),
    },
    // About this computer, asked with no project: a project's own pages have one already. Asked
    // with one, whether its folder is still made ready for OpenAgent.
    attention: async ({ project }, app) => (project === undefined ? noProjectYet((await app.settings.get(PROJECTS)).length) : notActivated(project)),
  },
})
