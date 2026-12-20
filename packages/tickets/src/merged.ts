import { join } from 'node:path'
import { commandWrite, nodeDataFiles } from '@openagt/store-filesystem'
import type { GitRunner } from '@openagt/hooks'
import { TICKETS_DIR } from './names.js'
import { nodeTicketsFs, readTickets, type Ticket } from './tickets.js'
import { lockOn, noteMerged } from './locks.js'
import { holdingRun } from './holding-run.js'
import { closeTicket } from './close.js'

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

/** A line `Closes tickets/<file>`, or with the path linked (`Closes [tickets/<file>](<page>)`): `<file>` its first group, or its second when linked. */
const CLOSES_LINE = /^\s*Closes\s+(?:tickets\/(\S+?\.md)|\[tickets\/(\S+?\.md)\]\(\S*\))\s*$/gim

/** The files a body names with its lines `Closes tickets/<file>`, the path linked or not, as `update-tickets` reads them. */
export function namedInBody(body: string | undefined): Set<string> {
  const named = new Set<string>()
  for (const [, plain, linked] of (body ?? '').matchAll(CLOSES_LINE)) named.add((plain ?? linked)!)
  return named
}

/** `body` with the path in each line `Closes tickets/<file>` a link to the ticket's page, for the tickets `pages` has one for, by file (#2933). */
export function linkClosedTickets(body: string, pages: ReadonlyMap<string, string>): string {
  return body.replace(CLOSES_LINE, (line, plain: string | undefined) => {
    const page = plain === undefined ? undefined : pages.get(plain)
    return page === undefined ? line : line.replace(`tickets/${plain}`, path => `[${path}](${page})`)
  })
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
 * released ({@link noteMerged}). `openedBy` says whether a run opened `pr`, where its card does not
 * say it yet. Answers the files closed. Throws where the project's data cannot be written.
 */
export async function closeMergedTickets(cwd: string, pr: MergedPullRequest, git: GitRunner, openedBy: (run: string) => Promise<boolean> = async () => false): Promise<string[]> {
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
async function doneWith(dir: string, holder: string | undefined, pr: MergedPullRequest, openedBy: (run: string) => Promise<boolean>): Promise<boolean> {
  const run = holder === undefined ? undefined : await holdingRun(dir, holder)
  if (!run) return false
  return run.ended || (run.pr !== undefined && sameAddress(run.pr) === sameAddress(pr.url)) || openedBy(holder!)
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
      if (merged === undefined || !(await holdingRun(dir, lockedBy))?.ended) continue
      await closeTicket(dir, file, fs, { pr: { url: merged } })
      closed.push(file)
    }
    return closed
  }, git)
}
