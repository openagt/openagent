import { defineModule, PROJECTS } from '@openagt/plugins'
import { findBeside } from './beside.js'
import { givenFolder } from './add.js'
import { listedProjects, repositoryHere } from './in-session.js'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import type { UiPlugin } from '@openagt/ui/plugin'
import { noProjectYet } from './attention.js'
import { notActivated } from './not-activated.js'

/**
 * projects, the module (#2394): the list of projects on this computer and what changes it, a
 * project added (by its folder or by its repository's address) and removed, each module cleaning up its own data. Its server part (`server.ts`) is what
 * the dashboard's picker, Add project, Remove project and Settings › Repos call.
 */
export default defineModule<UiPlugin & SessionPlugin>({
  name: 'projects',
  for: 'computer',
  sessions: {
    // In a project: its repository is here, and the repos it adds beside its own are found, or cloned as the
    // session's account. With no project, the ones on the list are offered to the agent.
    async beforeFolder(ctx) {
      if (ctx.project) {
        await repositoryHere(ctx.project, ctx.settings)
        ctx.repos.push(...(await findBeside(ctx.project, ctx)))
      } else ctx.projects.push(...(await listedProjects(ctx.settings)))
    },
  },
  ui: {
    folderGiven: (folder, lifecycle, { settings }) => givenFolder({ settings, lifecycle }, folder),
    // About this computer, asked with no project: a project's own pages have one already. Asked
    // with one, whether its folder is still made ready for OpenAgent.
    attention: async ({ project }, app) => (project === undefined ? noProjectYet((await app.settings.get(PROJECTS)).length) : notActivated(project)),
  },
})
