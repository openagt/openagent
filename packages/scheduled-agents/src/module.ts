import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import type { UiPlugin } from '@openagt/ui/plugin'
import { schedulersLifecycle } from './lifecycle.js'

/**
 * scheduled-agents, a plugin kept per project (#2394): the commands started on a schedule. Where its
 * Enabled row is on, the project's scheduler runs for as long as OpenAgent does, the project shows
 * its Automations page, and its runs get its skill and the command the skill teaches.
 */
export default defineModule<SkillsPlugin & UiPlugin>({
  name: 'scheduled-agents',
  plugin: { scope: 'project', label: 'Automations', about: 'Starts agents on a schedule. Adds the Automations page.' },
  ui: { lifecycle: schedulersLifecycle() },
  skills: { runSkills: () => [{ name: 'scheduler', dir: new URL('../', import.meta.url), command: 'scheduler' }] },
})
