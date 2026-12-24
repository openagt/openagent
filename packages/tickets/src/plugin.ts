import { nodeGitRunner } from '@openagt/git-branches'
import { defineModule } from '@openagt/hooks'
import { ticketsAttention } from './attention.js'
import { projectIssueClaims } from './claimants.js'
import { closeMergedTickets } from './merged.js'

/** The commands about the tickets that ship with them (#2394, decision 25), each a skill of its own in `commands/<name>/`. */
const COMMANDS = ['plan', 'plan-tickets', 'triage', 'update-tickets', 'suggest-tickets-to-work-on'] as const

/**
 * tickets, a plugin kept per project (#2394): the project's tickets. Where its Enabled row is on,
 * the project shows its Tickets page, and its runs get its skill, the command the skill teaches,
 * and the commands about the tickets. While none of its projects has a ticket, it says so as a
 * first step of this computer's (`attention.ts`). Who claimed an issue's ticket works on the issue
 * (`claimants.ts`): a maintainer's words there reach that session. As a pull request merges, it closes
 * the tickets it closes (`merged.ts`).
 */
export default defineModule({
  name: 'tickets',
  plugin: { scope: 'project', label: 'Tickets', about: 'Tickets with their plans, for you and your agents. Adds the Tickets page.' },
  hooks: {
    'app.attention': ticketsAttention(),
    'issue.assignedAgents': ({ project }) => projectIssueClaims(project.dir, nodeGitRunner()),
    'pullRequest.merged': ({ project, pullRequest, openedBy }) => closeMergedTickets(project.dir, pullRequest, nodeGitRunner(), openedBy),
    'run.skills': () => [
      { name: 'tickets', dir: new URL('../', import.meta.url), command: 'tickets' },
      ...COMMANDS.map(name => ({ name, dir: new URL(`../commands/${name}/`, import.meta.url) })),
    ],
  },
})
