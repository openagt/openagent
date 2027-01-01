import { join } from 'node:path'
import { commandReader } from '@openagt/command'
import type { AssignedSessions } from '@openagt/github/plugin'
import type { GitRunner } from '@openagt/git'
import { TICKETS_DIR, ticketClaimsName } from './names.js'
import { readTickets, type TicketsFs } from './tickets.js'

/**
 * The agents assigned to each issue an open ticket tracks (its `Issue:` line): who claimed the ticket, as
 * the tickets in `fs` keep them, its claims (`.claims.md`), its holder now first, also one whose
 * claim predates that record. A ticket nobody claimed is left out. Tickets names them as the agents
 * assigned to the issue (`issueAssignedSessions`), so a maintainer's words there reach the session that works on it.
 */
export async function issueClaims(fs: TicketsFs): Promise<AssignedSessions[]> {
  const tickets = await readTickets(TICKETS_DIR, fs)
  const found = await Promise.all(
    tickets.map(async (ticket): Promise<AssignedSessions | undefined> => {
      if (ticket.issue === undefined) return undefined
      const claims = ((await fs.read(join(TICKETS_DIR, ticketClaimsName(ticket.file)))) ?? '').split('\n').map(line => line.trim()).filter(Boolean)
      const agents = [...new Set([...(ticket.lockedBy !== undefined ? [ticket.lockedBy] : []), ...claims])]
      return agents.length > 0 ? { issue: ticket.issue.url, agents } : undefined
    }),
  )
  return found.filter(claims => claims !== undefined)
}

/** {@link issueClaims} of the project whose clone `cwd` is in; none when its data cannot be read. */
export async function projectIssueClaims(cwd: string, git: GitRunner): Promise<AssignedSessions[]> {
  const reader = await commandReader(cwd, git).catch(() => undefined)
  return reader !== undefined ? issueClaims(reader) : []
}
