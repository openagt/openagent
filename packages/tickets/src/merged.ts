import { join } from 'node:path'
import { nodeDataFiles } from '@openagt/local-data'
import { commandWrite } from '@openagt/command'
import type { MergedPullRequest } from '@openagt/github/plugin'
import type { GitRunner } from '@openagt/git'
import { TICKETS_DIR } from './names.js'
import { nodeTicketsFs, readTickets, type Ticket } from './tickets.js'
import { lockOn, noteMerged } from './locks.js'
import { holdingSession } from './holding-session.js'
import { closeTicket } from './close.js'

// The tickets a pull request closes, closed the moment it merges (2026-12-03). A ticket whose
// pull request merged waited for the next update from the issue tracker (`update-tickets`), up to
// its schedule's quarter of an hour, or a press on Update tickets, and said In review meanwhile:
// ticket clean-event-urls-without-random-suffix of suleimansh/ticket-platform did after PR #11 was
// merged from the session's page. The merge itself now closes them: github tells the
// plugins a pull request merged (`pullRequestMerged`), and Tickets closes the tickets it closes.

/** An address as it compares: no trailing slash, no fragment or query, in lower case. */
function sameAddress(url: string): string {
  return url.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
}

/** A line `Closes tickets/<file>`, or with the path linked (`Closes [tickets/<file>](<page>)`): `<file>` its first group, or its second when linked. */
const CLOSES_LINE = /^\s*Closes\s+(?:tickets\/(\S+?\.md)|\[tickets\/(\S+?\.md)\]\(\S*\))\s*$/gim

/** The files a body names with its lines `Closes tickets/<file>`, the path linked or not: the tickets a merge closes. */
export function namedInBody(body: string | undefined): Set<string> {
  const named = new Set<string>()
  for (const [, plain, linked] of (body ?? '').matchAll(CLOSES_LINE)) named.add((plain ?? linked)!)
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
 * plan and its claim, as `tickets close --pr` does, naming `pr` where it named none. One held by a
 * person, or by a session still at work that did not open `pr`, stays open, and closes once
 * released ({@link noteMerged}). `openedBy` says whether a session opened `pr`, where its card does not
 * say it yet. Answers the files closed. Throws where the project's data cannot be written.
 */
export async function closeMergedTickets(cwd: string, pr: MergedPullRequest, git: GitRunner, openedBy: (session: string) => Promise<boolean> = async () => false): Promise<string[]> {
  return commandWrite(cwd, async dir => {
    const fs = nodeDataFiles()
    const closed: string[] = []
    for (const file of ticketsClosedBy(await readTickets(join(dir, TICKETS_DIR), nodeTicketsFs()), pr)) {
      const lock = await lockOn(dir, file, fs)
      if (lock && !(await doneWith(dir, lock.holder, pr, openedBy))) {
        await noteMerged(dir, file, pr.url, fs)
        continue
      }
      await closeTicket(dir, file, fs, { pr: { url: pr.url, number: pr.number } })
      closed.push(file)
    }
    return closed
  }, git)
}

/** Whether `holder` has no more work on a ticket `pr` closes: a session that ended, or that opened `pr`. */
async function doneWith(dir: string, holder: string | undefined, pr: MergedPullRequest, openedBy: (session: string) => Promise<boolean>): Promise<boolean> {
  const session = holder === undefined ? undefined : await holdingSession(dir, holder)
  if (!session) return false
  return session.ended || (session.pr !== undefined && sameAddress(session.pr) === sameAddress(pr.url)) || openedBy(holder!)
}

/**
 * Close the tickets whose pull request merged while a session held them, once that session ended
 * without releasing them. Answers the files closed.
 */
export async function closeLeftTickets(cwd: string, git: GitRunner): Promise<string[]> {
  return commandWrite(cwd, async dir => {
    const fs = nodeDataFiles()
    const closed: string[] = []
    for (const { file, lockedBy } of await readTickets(join(dir, TICKETS_DIR), nodeTicketsFs())) {
      if (lockedBy === undefined) continue
      const merged = (await lockOn(dir, file, fs))?.merged
      if (merged === undefined || !(await holdingSession(dir, lockedBy))?.ended) continue
      await closeTicket(dir, file, fs, { pr: { url: merged } })
      closed.push(file)
    }
    return closed
  }, git)
}
