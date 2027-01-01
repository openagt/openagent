import { liftSkillRules, skillLink } from '@openagt/git-branches'
import { worksInFolder } from '@openagt/sessions/folder'
import { defineModule } from '@openagt/plugins'
import type { SessionPlugin } from '@openagt/sessions/plugin'
import { linkSkills } from './in-session.js'
import { skillsOf } from './plugin.js'

/** skills, the module: the skills a session gets, linked where it works, and the rules that hid their links taken back when its project is removed. Its server part (`server.ts`) is what Settings › Skills and the message box's Skills line call. */
export default defineModule<SessionPlugin>({
  name: 'skills',
  sessions: {
    async afterFolder({ id, project, workspace, options, agent, env, settings, plugins }) {
      if (workspace === undefined) return
      const skills = await skillsOf(plugins, { ...(project ? { project } : {}), agent, options })
      env['PATH'] = await linkSkills({ id, project, workspace, inFolder: worksInFolder(options), options: options.skills, path: env['PATH'], settings }, skills)
    },
    // Whichever modules were on for the sessions: every module's.
    async projectCleaned(project, plugins) {
      const given = await skillsOf(plugins, { project }, { every: true })
      await liftSkillRules(project.dir, await Promise.all(given.map(skillLink)))
    },
  },
})
