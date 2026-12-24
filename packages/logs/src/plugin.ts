import { defineModule } from '@openagt/hooks'

/**
 * logs, a plugin kept per project (#2394): the sessions, and looking back at them. Where its Enabled
 * row is on, the sidebar lists the project's sessions and the project shows its Logs page, and its
 * runs get its skill and the command the skill teaches.
 * The runs' records are kept whatever it says: they are agent-driver's, which this package reads.
 */
export default defineModule({
  name: 'logs',
  plugin: { scope: 'project', label: 'Logs', about: 'Your sessions in the sidebar and on the Logs page, and agents look back at earlier ones.' },
  hooks: { 'run.skills': () => [{ name: 'logs', dir: new URL('../', import.meta.url), command: 'logs' }] },
})
