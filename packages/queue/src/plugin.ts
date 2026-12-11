import { defineModule } from '@openagt/hooks'

/**
 * queue, a plugin kept per project (#2394): the project's agent queue. Where its Enabled row is on,
 * the project shows its Queue page, and its runs get its skill and the command the skill teaches,
 * and the command about the queue that ships with it (decision 25): `work-queue`, a skill of its
 * own in `commands/`. An empty queue is no setup to ask for (#2715): agents empty it as they work.
 */
export default defineModule({
  name: 'queue',
  plugin: { scope: 'project', label: 'Queue', about: 'What agents work on next, in order. Adds the Queue page.' },
  hooks: {
    'run.skills': () => [
      { name: 'queue', dir: new URL('../', import.meta.url), command: 'queue' },
      { name: 'work-queue', dir: new URL('../commands/work-queue/', import.meta.url) },
    ],
  },
})
