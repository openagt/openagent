import { join } from 'node:path'
import type { DataFiles } from '@openagt/store-filesystem'
import { CLOSED_DIR, TICKETS_DIR, ticketClaimsName, ticketLockName, ticketPlanName } from './names.js'

// Closing a ticket keeps it: it goes to `tickets/closed/` with its plan and who claimed it, and its
// claim is lifted. A link to it, as an agent's comment on an issue gives (#2626's first comment
// linked 2026-12-09_agent-session-byline, and its page said "This ticket does not exist." once its
// pull request merged), still opens its page, which says it closed and names its pull request.

/** The pull request a ticket closes with, as its `PR:` line links it. */
export interface ClosingPullRequest {
  url: string
  /** Its number, the link's text as `#<number>`; read off the address when not given. */
  number?: number
}

/** Today, yyyy-mm-dd in UTC: the day a ticket closing now says it closed. */
export function today(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/** A pull request's `PR:` line: `PR: [#<number>](<url>)`, or the bare address where no number is known. */
export function prLine(pr: ClosingPullRequest): string {
  const number = pr.number ?? /\/pull\/(\d+)\/?(?:[?#].*)?$/.exec(pr.url)?.[1]
  return number === undefined ? `PR: ${pr.url}` : `PR: [#${number}](${pr.url})`
}

/**
 * A ticket's text as it closes: `Closed: <day>` above everything, then `pr`'s `PR:` line where the
 * ticket names no pull request yet, so its page says which one closed it.
 */
export function closedContent(content: string, day: string, pr?: ClosingPullRequest): string {
  const lines = content.split('\n')
  const titleAt = lines.findIndex(line => line.startsWith('# '))
  const head = titleAt === -1 ? [] : lines.slice(0, titleAt)
  const named = head.some(line => /^PR:/i.test(line))
  const added = [`Closed: ${day}`, ...(pr && !named ? [prLine(pr)] : [])]
  // With no lines above its title, or no title at all, the ticket's text starts below a blank line.
  return `${added.join('\n')}\n${head.length === 0 ? '\n' : ''}${content}`
}

/**
 * Close ticket `file` of the project's data at `dir`: it, its plan and its claims go to
 * `tickets/closed/`, its text saying the day it closed (and `pr`, where it named no pull request),
 * and its lock goes. The caller has checked the ticket is there and nobody else holds it.
 */
export async function closeTicket(dir: string, file: string, files: DataFiles, opts: { day?: string; pr?: ClosingPullRequest } = {}): Promise<void> {
  const open = join(dir, TICKETS_DIR)
  const closed = join(open, CLOSED_DIR)
  const content = await files.read(join(open, file))
  // Written where it goes first, removed from where it was after: a close cut short leaves it twice, never nowhere.
  await files.write(join(closed, file), closedContent(content, opts.day ?? today(), opts.pr))
  for (const name of [ticketPlanName(file), ticketClaimsName(file)]) {
    const sibling = await files.read(join(open, name)).catch(() => undefined)
    if (sibling !== undefined) await files.write(join(closed, name), sibling)
  }
  for (const name of [file, ticketPlanName(file), ticketLockName(file), ticketClaimsName(file)]) await files.remove(join(open, name)).catch(() => {})
}
