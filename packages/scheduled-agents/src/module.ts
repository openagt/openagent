import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import type { UiPlugin } from '@openagt/ui/plugin'
import { schedulersLifecycle } from './lifecycle.js'

/**
 * scheduled-agents, with no switch of its own (#3284): the Automations page and card of every project (`./dashboard`),
 * and the project's scheduler, which runs for as long as OpenAgent does wherever an automation is on. Each automation
 * has a switch, which starts off, but one that comes and goes with its plugin (`with-plugin`). The sessions of every
 * project get its skill and the command the skill teaches. A session with no project gets neither: a scheduler is a
 * project's.
 */
export default defineModule<SkillsPlugin & UiPlugin>({
  name: 'scheduled-agents',
  skills: { sessionSkills: ({ project }) => (project ? [{ name: 'scheduler', dir: new URL('../', import.meta.url), command: 'scheduler' }] : []) },
  ui: { lifecycle: schedulersLifecycle() },
})
