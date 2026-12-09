import { commandReader } from '@openagt/store-filesystem'
import type { GitRunner } from '@openagt/hooks'
import { TICKETS_DIR } from './names.js'
import { readTicket } from './tickets.js'

/** A ticket by its file, with the effort and the uncertainty its plan rates it at, each when it does. */
export interface RatedTicket {
  file: string
  effort?: number
  uncertainty?: number
}

/**
 * The tickets `files` of the project at `cwd`, each with its plan's ratings, as a comment's first
 * line says them (#2642): a ticket that cannot be read, or with no plan, is answered unrated.
 */
export async function ticketRatings(cwd: string, files: Iterable<string>, git: GitRunner): Promise<RatedTicket[]> {
  const reader = await commandReader(cwd, git).catch(() => undefined)
  return Promise.all([...files].map(async file => {
    const ticket = reader !== undefined ? await readTicket(TICKETS_DIR, file, reader).catch(() => null) : null
    return {
      file,
      ...(ticket?.effort !== undefined ? { effort: ticket.effort } : {}),
      ...(ticket?.uncertainty !== undefined ? { uncertainty: ticket.uncertainty } : {}),
    }
  }))
}
