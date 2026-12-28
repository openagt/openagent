import { join } from 'node:path'
import { commandReader } from '@openagt/hooks/command'
import type { AssignedAgents } from '@openagt/github/plugin'
import type { GitRunner } from '@openagt/hooks'
import { TICKETS_DIR, ticketClaimsName } from './names.js'
import { readTickets, type TicketsFs } from './tickets.js'

/**
 * The agents assigned to each issue an open ticket tracks (its `Issue:` line): who claimed the ticket, as
 * the tickets in `fs` keep them, its claims (`.claims.md`), its holder now first, also one whose
 * claim predates that record. A ticket nobody claimed is left out. Tickets names them as the agents
 * assigned to the issue (`issueAssignedAgents`), so a maintainer's words there reach the session that works on it.
 */
export async function issueClaims(fs: TicketsFs): Promise<AssignedAgents[]> {
  const tickets = await readTickets(TICKETS_DIR, fs)
  const found = await Promise.all(
    tickets.map(async (ticket): Promise<AssignedAgents | undefined> => {
      if (ticket.issue === undefined) return undefined
      const claims = ((await fs.read(join(TICKETS_DIR, ticketClaimsName(ticket.file)))) ?? '').split('\n').map(line => line.trim()).filter(Boolean)
      const agents = [...new Set([...(ticket.lockedBy !== undefined ? [ticket.lockedBy] : []), ...claims])]
      return agents.length > 0 ? { issue: ticket.issue.url, agents } : undefined
    }),
  )
  return found.filter(claims => claims !== undefined)
}

/** {@link issueClaims} of the project whose clone `cwd` is in; none when its data cannot be read. */
export async function projectIssueClaims(cwd: string, git: GitRunner): Promise<AssignedAgents[]> {
  const reader = await commandReader(cwd, git).catch(() => undefined)
  return reader !== undefined ? issueClaims(reader) : []
}
