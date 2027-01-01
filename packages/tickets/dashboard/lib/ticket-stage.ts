import { sessionSaid } from '@openagt/sessions/parts'
import { claimState, heldBack } from '../../src/module.js'
import type { WorkspaceTicket } from './types.js'

/** Where a ticket stands, as a list says it: the first that holds of claimed, closed, in review, waiting, planned. No list holds a closed one: its own page says it. */
export type TicketStageId = 'claimed' | 'closed' | 'in-review' | 'waiting' | 'planned' | 'unplanned'

export const STAGE_LABEL: Record<TicketStageId, string> = {
  claimed: 'Claimed',
  closed: 'Closed',
  'in-review': 'In review',
  waiting: 'Waiting',
  planned: 'Planned',
  unplanned: 'Unplanned',
}

/** The order a list grouped by stage shows its parts in: what agents hold, then what is next for them, then what is held back. */
export const STAGE_ORDER: readonly TicketStageId[] = ['claimed', 'in-review', 'planned', 'unplanned', 'waiting']

/** The board's columns, left to right: the way a ticket goes, from written to planned, claimed and in review; what waits on something at the end. */
export const BOARD_ORDER: readonly TicketStageId[] = ['unplanned', 'planned', 'claimed', 'in-review', 'waiting']

export function ticketStage(ticket: Pick<WorkspaceTicket, 'locked' | 'closed' | 'pr' | 'waiting' | 'planned'>): TicketStageId {
  if (ticket.locked) return 'claimed'
  return heldBack(ticket) ?? (ticket.planned ? 'planned' : 'unplanned')
}

/** Whether the session holding a claim is at work right now: its mark pulses and the claim is said in colour. */
export function claimWorking(ticket: Pick<WorkspaceTicket, 'holderStatus'>): boolean {
  return ticket.holderStatus === 'running'
}

/** How the session holding a claim stands, said after its name: "working", "waits on your answer", "session done". */
export function claimStanding(holderStatus: string): string {
  return claimState(holderStatus) === 'stale' ? `session ${holderStatus}` : sessionSaid(holderStatus)
}
