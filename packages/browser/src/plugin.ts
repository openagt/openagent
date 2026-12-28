import { defineModule } from '@openagt/hooks'
import type { SkillsPlugin } from '@openagt/skills/plugin'

/**
 * browser, a plugin kept per project (#2394): a headless Chrome the agent drives. Where its Enabled
 * row is on, the project's runs get its skill and the command the skill teaches.
 */
export default defineModule<SkillsPlugin>({
  name: 'browser',
  plugin: { scope: 'project', label: 'Browser', about: 'Agents open and click web pages, and you watch live.' },
  hooks: {},
  skills: { runSkills: () => [{ name: 'browser', dir: new URL('../', import.meta.url), command: 'browser' }] },
})
