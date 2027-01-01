import type { HoldingSession, Ticket, TicketDetail } from '../../src/module.js'

// The tickets as the module's pages show them: the rows `list` answers, with the holder of a claim
// resolved against the project's sessions the dashboard knows.

/** A ticket as the pages show it: a row `list` answers, with the session behind its claim when the lock names one. */
export interface WorkspaceTicket extends Ticket {
  /** The session whose id the lock names, when it is one of this project's (`withHolder`). */
  lockedBySession?: HoldingSession
  /** How that session stands (`ModuleSession.status`). */
  holderStatus?: string
}

/** One ticket with its entire markdown, for its own page. */
export interface WorkspaceTicketDetail extends WorkspaceTicket, TicketDetail {}

/** One project's tickets, for the cross-project list. */
export interface ProjectTickets {
  projectId: string
  projectName: string
  tickets: WorkspaceTicket[]
}
