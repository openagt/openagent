import { formatDay, type Preferences, type WaitingItem } from '@openagt/ui/module'
import { STATE_GROUPS, sessionLabel, stateGroupOf } from '@openagt/sessions/parts'
import type { SessionRow } from './sessions.js'

/** An order the sidebar's list of sessions offers. */
export type RecentsSort = NonNullable<Preferences['recentsSort']>

/** The orders, as the sidebar's menu lists them: the default first. */
export const RECENTS_SORT_LABELS: Readonly<Record<RecentsSort, string>> = {
  prompted: 'Last prompt',
  created: 'Date created',
  updated: 'Last updated',
  name: 'Name',
}

/** What the sidebar's list is grouped by. */
export type RecentsGroup = NonNullable<Preferences['recentsGroup']>

/** The groupings, as the sidebar's menu lists them: the default first. */
export const RECENTS_GROUP_LABELS: Readonly<Record<RecentsGroup, string>> = {
  none: 'Nothing',
  state: 'State',
  project: 'Project',
  day: 'Day',
}

/** What a group of sessions with no project is called. */
export const NO_PROJECT_LABEL = 'No project'

/**
 * The date of a session that the list is ordered by, which its row's age and its day say too: its last
 * prompt, its last update, or its start; by name, its start.
 */
export function dateOf(session: SessionRow, order: RecentsSort): string {
  return order === 'prompted' ? session.promptedAt : order === 'updated' ? session.updatedAt : session.startedAt
}

/**
 * The sessions in one of the orders. By the last prompt, the default of the sidebar and the Logs page's
 * order, the session last prompted is first, whoever or whatever prompted it (a person, the scheduler, a
 * comment): it keeps its place while it works and when it ends. By creation, a session never moves. By
 * the last update, the session that did something last is first. By name, as the rows say it.
 */
export function sortSessions<R extends { session: SessionRow }>(rows: readonly R[], order: RecentsSort): R[] {
  const newestFirst = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0)
  const byCreated = (a: R, b: R) => newestFirst(a.session.startedAt, b.session.startedAt) || newestFirst(a.session.id, b.session.id)
  if (order === 'name') return [...rows].sort((a, b) => sessionLabel(a.session).localeCompare(sessionLabel(b.session), undefined, { sensitivity: 'base', numeric: true }) || byCreated(a, b))
  return [...rows].sort((a, b) => newestFirst(dateOf(a.session, order), dateOf(b.session, order)) || byCreated(a, b))
}

/**
 * The ordered sessions cut into the groups the person picked, each under its line: by state, what waits
 * on the person first, then what works, then what is done, sessions all alike staying one list; by project, a project's sessions together where its first stands, the sessions with none under "No project"; by day,
 * the day of the date the list is ordered by. A list ordered by name has no days to cut it by, so
 * it stays one list, as does any list not grouped; one list has no line.
 */
export function groupSessions<R extends { session: SessionRow; project?: string; need?: WaitingItem | undefined }>(rows: readonly R[], by: RecentsGroup, order: RecentsSort, now: Date = new Date()): { label?: string; rows: R[] }[] {
  if (by === 'none' || (by === 'day' && order === 'name')) return [{ rows: [...rows] }]
  if (by === 'state') {
    const cut = STATE_GROUPS.map(label => ({ label, rows: rows.filter(row => stateGroupOf(row.session, row.need) === label) })).filter(group => group.rows.length > 0)
    return cut.length > 1 ? cut : [{ rows: [...rows] }]
  }
  const labelOf = (row: R) => (by === 'project' ? (row.project ?? NO_PROJECT_LABEL) : formatDay(dateOf(row.session, order), now))
  const groups = new Map<string, R[]>()
  for (const row of rows) groups.set(labelOf(row), [...(groups.get(labelOf(row)) ?? []), row])
  return [...groups].map(([label, rows]) => ({ label, rows }))
}

/** The first `count` rows of the groups, counted across them in the order they are shown; a group none of them is in goes. */
export function firstRows<G extends { rows: readonly unknown[] }>(groups: readonly G[], count: number): G[] {
  let left = count
  return groups.flatMap(group => {
    const rows = group.rows.slice(0, left)
    left -= rows.length
    return rows.length > 0 ? [{ ...group, rows }] : []
  })
}
