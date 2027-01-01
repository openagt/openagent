import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import type { UiPlugin } from '@openagt/ui/plugin'
import { readPeopleAhead } from './people-ahead.js'

/**
 * logs, a plugin kept per project (#2394): the sessions, and looking back at them. Where its Enabled
 * row is on, the sidebar lists the project's sessions and the project shows its Logs page, and its
 * sessions get its skill and the command the skill teaches.
 * The sessions' records are kept whatever it says: they are sessions', which this package reads.
 */
export default defineModule<SkillsPlugin & UiPlugin>({
  name: 'logs',
  plugin: { scope: 'project', label: 'Logs', about: 'Lists your sessions in the sidebar and on the Logs page, and lets agents look up earlier ones.' },
  // Not waited for: the app starts without it.
  ui: { lifecycle: { started: app => void readPeopleAhead(app) } },
  skills: { sessionSkills: () => [{ name: 'logs', dir: new URL('../', import.meta.url), command: 'logs' }] },
})
