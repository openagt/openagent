import { boundaryFromResetsAt, parseResetsAt, type DriverQuotaWindow, type QuotaBoundary } from '@openagt/agent-driver/browser'

/**
 * The stand-down: unattended work stops once a window in force passes the boundary plus the line. The boundary, how
 * much of the account's week may have been spent by now, is agent-driver's (its `usage/quota-boundary.ts`, #879/#960),
 * which the usage card draws. Work a person asks for cannot be starved so by work nobody asked for.
 */

/** One quota window measured against the boundary. */
export interface BoundaryWindow {
  /** The window's own label, as the agent phrased it. */
  label: string
  /** How much of it is gone, 0-100. */
  percentUsed: number
  /** Whether it has reached the limit in force. */
  reached: boolean
}

/**
 * The line unattended work actually stops at (#960).
 *
 * The boundary is the policy; this is the policy plus whatever the user asked for with the
 * slider. They are separate values because the panel draws both: moving your own limit should
 * not silently redraw the boundary it is measured against.
 */
export interface QuotaLimit {
  /** Where the limit sits, 0-100. */
  percent: number
  /** How far it is from the boundary, in percentage points. `0` is the default policy. */
  offset: number
}

/** Where the account stands against its boundary. */
export interface QuotaBoundaryStatus {
  boundary: QuotaBoundary
  /** The line in force, which is the boundary unless the user moved it (#960). */
  limit: QuotaLimit
  /** The windows in force: the account's week, plus the selected model's own week when we can tell which it is. */
  windows: BoundaryWindow[]
  /** The window that has reached the limit, or `null` while there is room. */
  reached: BoundaryWindow | null
}

/** The model name a `week-model` window is about, e.g. `Current week (Fable)` -> `fable`. */
function windowModel(label: string): string | undefined {
  return /\(([^)]+)\)/.exec(label)?.[1]?.trim().toLowerCase()
}

/** When the week resets: the exact time where the reading has it (a turn's rate-limit line), else read off the agent's words. */
function weekResetsAt(week: DriverQuotaWindow, now: number): number | undefined {
  if (week.resetsAt !== undefined) return week.resetsAt
  return week.resetsAtText ? parseResetsAt(week.resetsAtText, now) : undefined
}

/**
 * Measure the account's windows against the boundary (#879).
 *
 * Both weekly windows bind at once — the account's week and, per Rom's edit, the
 * selected model's own week — so each is measured against the same boundary and
 * whichever reaches it first is the one that stops the work. The model's window
 * is only included when we can tell which model it belongs to; an unrecognized
 * one is left out rather than allowed to stop work for a model nobody selected.
 *
 * `undefined` when there is no reading, or when the week's reset cannot be
 * placed. That is "we do not know", and each caller decides what to do with it:
 * the per-agent guard carries on, unattended work stands down.
 */
export function quotaBoundaryStatus(input: {
  windows: DriverQuotaWindow[]
  now: number
  /** The model the work will run on, e.g. `claude-fable-5`. Its own week joins the gate when given. */
  model?: string
  /**
   * How far the automatic-consumption limit sits from the boundary, in percentage points (#960).
   * Omitted or `0` is the spend-boundary policy (#879): the limit *is* the boundary.
   */
  limitOffset?: number
}): QuotaBoundaryStatus | undefined {
  const week = input.windows.find(w => w.kind === 'week')
  const resetsAt = week && weekResetsAt(week, input.now)
  if (resetsAt === undefined) return undefined
  const boundary = boundaryFromResetsAt(resetsAt, input.now)

  const model = input.model?.toLowerCase()
  const inForce = input.windows.filter(w => {
    if (w.kind === 'week') return true
    if (w.kind !== 'week-model' || !model) return false
    const name = windowModel(w.label)
    return name !== undefined && model.includes(name)
  })

  // Clamped, so a limit dragged past either end of the week stops at the week rather than
  // becoming unreachable (which would read as "never stop") or negative (as "always stopped").
  const offset = input.limitOffset ?? 0
  const limit: QuotaLimit = { percent: Math.min(Math.max(boundary.percent + offset, 0), 100), offset }

  const windows = inForce.map(w => ({
    label: w.label,
    percentUsed: w.percentUsed,
    reached: w.percentUsed >= limit.percent,
  }))
  return { boundary, limit, windows, reached: windows.find(w => w.reached) ?? null }
}

/** Why a run does not start when the one Claude Code login's usage cannot be read. */
export const QUOTA_UNREAD = 'the quota could not be read, so there is no way to tell what is spare'

/** Whether a run may start against the boundary, and the one line that says why not. */
export type QuotaDecision = { start: true } | { start: false; reason: string }

/**
 * The gate the tick asks before it spends: no reading, or a week the reader cannot place, is
 * "we do not know", and unattended work stands down on not knowing. A reached window names the
 * line it stopped at, the offset included, so a stand-down reads as a setting and not as a bug.
 */
export function quotaHeadroom(quota: QuotaBoundaryStatus | undefined): QuotaDecision {
  if (!quota) return { start: false, reason: QUOTA_UNREAD }
  const reached = quota.reached
  if (!reached) return { start: true }
  const { limit, boundary } = quota
  const offset = Math.round(limit.offset * 10) / 10
  const moved = offset === 0 ? '' : ` (${offset > 0 ? '+' : ''}${offset} points on the week's pace)`
  return { start: false, reason: `${reached.label} has ${Math.round(100 - reached.percentUsed)}% left: on day ${boundary.day} of the week automations stop at ${Math.round(100 - limit.percent)}% left${moved}` }
}
