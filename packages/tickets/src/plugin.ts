import { nodeGitRunner } from '@openagt/git'
import type { GithubPlugin } from '@openagt/github/plugin'
import { defineModule } from '@openagt/plugins'
import type { SkillsPlugin } from '@openagt/skills/plugin'
import type { UiPlugin } from '@openagt/ui/plugin'
import { ticketsAttention } from './attention.js'
import { projectIssueClaims } from './claimants.js'
import { closeMergedTickets } from './merged.js'

/** The commands about the tickets and the queue that ship with them (#2394, decision 25), each a skill of its own in `commands/<name>/`. */
const COMMANDS = ['plan', 'plan-tickets', 'triage', 'update-tickets', 'suggest-tickets-to-work-on', 'work-queue'] as const

/**
 * tickets, a plugin kept per project (#2394): the project's tickets, and the agent queue they are
 * worked from (#3149). Where its Enabled row is on, the project shows its Tickets and Queue pages,
 * and its runs get the skill of each, the command each skill teaches, and the commands about them.
 * Its switch leaves its automations off (`starts-off`, #3284): wanting tickets is not wanting agents
 * at work on them unasked. While none of its projects has a ticket, it says so as a first step of this
 * computer's (`attention.ts`); an empty queue is no setup to ask for (#2715): agents empty it as
 * they work. Who claimed an issue's ticket works on the issue
 * (`claimants.ts`): a maintainer's words there reach that session. As a pull request merges, it closes
 * the tickets it closes (`merged.ts`).
 */
export default defineModule<GithubPlugin & SkillsPlugin & UiPlugin>({
  name: 'tickets',
  plugin: { scope: 'project', label: 'Tickets', about: 'Tickets with their plans, and the queue of what agents work on next. Adds the Tickets and Queue pages.' },
  ui: { attention: ticketsAttention() },
  github: {
    issueAssignedAgents: ({ project }) => projectIssueClaims(project.dir, nodeGitRunner()),
    pullRequestMerged: ({ project, pullRequest, openedBy }) => closeMergedTickets(project.dir, pullRequest, nodeGitRunner(), openedBy),
  },
  skills: {
    runSkills: () => [
      { name: 'tickets', dir: new URL('../', import.meta.url), command: 'tickets' },
      { name: 'queue', dir: new URL('../skills/queue/', import.meta.url), command: 'queue' },
      ...COMMANDS.map(name => ({ name, dir: new URL(`../commands/${name}/`, import.meta.url) })),
    ],
  },
})
