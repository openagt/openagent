import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'

/**
 * browser, a plugin kept per project (#2394): a headless Chrome the agent drives. Where its Enabled
 * row is on, the project's sessions get its skill and the command the skill teaches.
 */
export default defineModule<SkillsPlugin>({
  name: 'browser',
  plugin: { scope: 'project', label: 'Browser', about: 'Lets agents use a browser, which you can watch live.' },
  skills: { sessionSkills: () => [{ name: 'browser', dir: new URL('../', import.meta.url), command: 'browser' }] },
})
