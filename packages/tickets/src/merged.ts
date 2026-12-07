import { join } from 'node:path'
import { commandWrite, nodeDataFiles } from '@openagt/store-filesystem'
import type { GitRunner } from '@openagt/hooks'
import { TICKETS_DIR, ticketClaimsName, ticketLockName, ticketPlanName } from './names.js'
import { nodeTicketsFs, readTickets, type Ticket } from './tickets.js'
import { lockOn } from './locks.js'

// The tickets a pull request closes, closed the moment it merges (2026-12-03). A ticket whose
// pull request merged waited for the next update from the issue tracker (`update-tickets`), up to
// its schedule's quarter of an hour, or a press on Update tickets, and said In review meanwhile:
// ticket clean-event-urls-without-random-suffix of suleimansh/ticket-platform did after PR #11 was
// merged from the session's page. The merge itself now closes them, as it brings the project's
// folder up to main: the dashboard's Merge PR, an agent's `github merge`, a request opened merged.

/** A pull request that merged: its number, its address, and its body, where the merge read it. */
export interface MergedPullRequest {
  number: number
  url: string
  body?: string
}

/** An address as it compares: no trailing slash, no fragment or query, in lower case. */
function sameAddress(url: string): string {
  return url.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
}

/** The files a body names with its lines `Closes tickets/<file>`, as `update-tickets` reads them. */
export function namedInBody(body: string | undefined): Set<string> {
  const named = new Set<string>()
  for (const [, file] of (body ?? '').matchAll(/^\s*Closes\s+tickets\/(\S+?\.md)\s*$/gim)) named.add(file!)
  return named
}

/**
 * The tickets `pr` closes: each whose `PR:` line links it (by its address, or a bare `#<number>`),
 * and each its body names with a line `Closes tickets/<file>`.
 */
export function ticketsClosedBy(tickets: readonly Ticket[], pr: MergedPullRequest): string[] {
  const named = namedInBody(pr.body)
  const url = sameAddress(pr.url)
  return tickets
    .filter(ticket => named.has(ticket.file) || (ticket.pr?.url !== undefined ? sameAddress(ticket.pr.url) === url : ticket.pr?.label.trim() === `#${pr.number}`))
    .map(ticket => ticket.file)
}

/**
 * Close the tickets of the project at `cwd` that `pr` closes, now that it merged: each with its
 * plan and its claim, as `tickets close` does. A ticket someone holds stays, as the update from
 * the tracker leaves it. Answers the files closed. Throws where the project's data cannot be written.
 */
export async function closeMergedTickets(cwd: string, pr: MergedPullRequest, git: GitRunner): Promise<string[]> {
  return commandWrite(cwd, async dir => {
    const fs = nodeDataFiles()
    const closed: string[] = []
    for (const file of ticketsClosedBy(await readTickets(join(dir, TICKETS_DIR), nodeTicketsFs()), pr)) {
      if (await lockOn(dir, file, fs)) continue
      for (const name of [file, ticketPlanName(file), ticketLockName(file), ticketClaimsName(file)]) await fs.remove(join(dir, TICKETS_DIR, name)).catch(() => {})
      closed.push(file)
    }
    return closed
  }, git)
}
