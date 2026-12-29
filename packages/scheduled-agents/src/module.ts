import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'

/**
 * scheduled-agents, a core module (#3284): the runs of every project get its skill and the command
 * the skill teaches. A session with no project gets neither: a scheduler is a project's.
 */
export default defineModule<SkillsPlugin>({
  name: 'scheduled-agents',
  skills: { runSkills: ({ project }) => (project ? [{ name: 'scheduler', dir: new URL('../', import.meta.url), command: 'scheduler' }] : []) },
})
