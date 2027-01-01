import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'

/**
 * discord, a plugin kept per project (#2394): the agent posts to the team's Discord channel. Where
 * its Enabled row is on, the project's sessions get its skill and the command the skill teaches.
 */
export default defineModule<SkillsPlugin>({
  name: 'discord',
  plugin: { scope: 'project', label: 'Discord', about: 'Agents post to a Discord channel.' },
  skills: { sessionSkills: () => [{ name: 'discord', dir: new URL('../', import.meta.url), command: 'discord' }] },
})
