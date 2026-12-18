import { join } from 'node:path'
import { commandReader } from '@openagt/store-filesystem'
import type { GitRunner } from '@openagt/hooks'
import { TICKETS_DIR, ticketClaimsName } from './names.js'
import { readTickets, type TicketsFs } from './tickets.js'

/** An issue an open ticket tracks, by its address, and who claimed the ticket, newest first, each once: a run's id or a branch. */
export interface IssueClaims {
  issue: string
  holders: string[]
}

/**
 * Who claimed each open ticket that tracks an issue (its `Issue:` line), as the tickets in `fs`
 * keep them: its claims (`.claims.md`), its holder now first, also one whose claim predates that
 * record. A ticket nobody claimed is left out. The reply look hands what a maintainer writes on such
 * an issue to the session that works on it.
 */
export async function issueClaims(fs: TicketsFs): Promise<IssueClaims[]> {
  const tickets = await readTickets(TICKETS_DIR, fs)
  const found = await Promise.all(
    tickets.map(async (ticket): Promise<IssueClaims | undefined> => {
      if (ticket.issue === undefined) return undefined
      const claims = ((await fs.read(join(TICKETS_DIR, ticketClaimsName(ticket.file)))) ?? '').split('\n').map(line => line.trim()).filter(Boolean)
      const holders = [...new Set([...(ticket.lockedBy !== undefined ? [ticket.lockedBy] : []), ...claims])]
      return holders.length > 0 ? { issue: ticket.issue.url, holders } : undefined
    }),
  )
  return found.filter(claims => claims !== undefined)
}

/** {@link issueClaims} of the project whose clone `cwd` is in; none when its data cannot be read. */
export async function projectIssueClaims(cwd: string, git: GitRunner): Promise<IssueClaims[]> {
  const reader = await commandReader(cwd, git).catch(() => undefined)
  return reader !== undefined ? issueClaims(reader) : []
}
