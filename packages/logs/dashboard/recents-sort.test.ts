import { describe, expect, test } from 'vitest'
import type { WaitingItem } from '@openagt/ui/module'
import { firstRows, groupSessions, sortSessions } from './recents-sort.js'
import type { SessionRow } from './sessions.js'

const row = (id: string, startedAt: string, updatedAt: string, title: string, promptedAt = startedAt) => ({ session: { id, status: 'done', startedAt, promptedAt, updatedAt, title, prs: [] } as SessionRow })

// An old session answered just now (still holding its checkout), a newer one, the newest.
const ROWS = [
  row('old', '2026-10-18T10:00:00Z', '2026-10-20T09:00:00Z', 'Interactive question'),
  row('mid', '2026-10-19T10:00:00Z', '2026-10-19T10:05:00Z', 'add readme sentence'),
  row('new', '2026-10-20T08:00:00Z', '2026-10-20T08:01:00Z', 'Create test.md file'),
]

describe('the sidebar\'s order', () => {
  test('by the last prompt, the session last prompted first: an old one prompted again goes first, one that ended since does not move', () => {
    const rows = [...ROWS, row('again', '2026-10-10T10:00:00Z', '2026-10-20T08:40:00Z', 'Prompted again', '2026-10-20T08:30:00Z')]
    expect(sortSessions(rows, 'prompted').map(r => r.session.id)).toEqual(['again', 'new', 'mid', 'old'])
    expect(groupSessions(sortSessions(rows, 'prompted').slice(0, 1), 'day', 'prompted', new Date('2026-10-20T12:00:00Z'))[0]!.label).toBe('Today')
  })

  test('by creation, newest first, whatever order the server listed them in: an answered session keeps its place', () => {
    expect(sortSessions(ROWS, 'created').map(r => r.session.id)).toEqual(['new', 'mid', 'old'])
  })

  test('by the last update, the session that did something last first', () => {
    expect(sortSessions(ROWS, 'updated').map(r => r.session.id)).toEqual(['old', 'new', 'mid'])
  })

  test('by name, as the rows say it, whatever its case', () => {
    expect(sortSessions(ROWS, 'name').map(r => r.session.id)).toEqual(['mid', 'new', 'old'])
  })
})

describe('what the sidebar\'s list is cut by', () => {
  const now = new Date('2026-10-20T12:00:00')
  const of = (project: string | undefined, id: string, startedAt: string, updatedAt = startedAt) => ({ ...row(id, startedAt, updatedAt, id), ...(project ? { project } : {}) })
  const rows = [of('shop', 'a', '2026-10-20T08:00:00'), of(undefined, 'b', '2026-10-20T07:00:00'), of('shop', 'c', '2026-10-19T08:00:00', '2026-10-20T11:00:00')]
  const cut = (groups: { label?: string; rows: { session: SessionRow }[] }[]) => groups.map(group => [group.label, group.rows.map(r => r.session.id)])

  test('by nothing it is one list, with no line', () => {
    expect(cut(groupSessions(rows, 'none', 'created', now))).toEqual([[undefined, ['a', 'b', 'c']]])
  })

  test('by state, what waits on the person stands over what works, and that over what is done, each in the order; sessions all alike are one list', () => {
    const standing = (id: string, status: SessionRow['status']) => ({ session: { ...row(id, '2026-10-20T08:00:00', '2026-10-20T08:00:00', id).session, status } })
    const mixed = [standing('a', 'done'), standing('b', 'running'), standing('c', 'failed'), standing('d', 'waiting'), standing('e', 'running'), { ...standing('f', 'done'), need: { words: 'Needs merge' } as WaitingItem }]
    expect(cut(groupSessions(mixed, 'state', 'name', now))).toEqual([['Waiting', ['d', 'f']], ['Working', ['b', 'e']], ['Done', ['a', 'c']]])
    expect(cut(groupSessions(rows, 'state', 'created', now))).toEqual([[undefined, ['a', 'b', 'c']]])
  })

  test('by project, a project\'s sessions stand together where its newest stands, those with none under "No project"', () => {
    expect(cut(groupSessions(rows, 'project', 'created', now))).toEqual([['shop', ['a', 'c']], ['No project', ['b']]])
  })

  test('by day, the day of the date the list is ordered by: when a session started, or when it last did something', () => {
    expect(cut(groupSessions(rows, 'day', 'created', now))).toEqual([['Today', ['a', 'b']], ['Yesterday', ['c']]])
    expect(cut(groupSessions(sortSessions(rows, 'updated'), 'day', 'updated', now))).toEqual([['Today', ['c', 'a', 'b']]])
  })

  test('a list ordered by name has no days to cut it by', () => {
    expect(cut(groupSessions(rows, 'day', 'name', now))).toEqual([[undefined, ['a', 'b', 'c']]])
  })
})

test('the first rows are counted across the groups, in the order shown, and a group with none of them goes', () => {
  const groups = [{ label: 'Working', rows: [1, 2] }, { label: 'Done', rows: [3, 4, 5] }, { label: 'Older', rows: [6] }]
  expect(firstRows(groups, 4)).toEqual([{ label: 'Working', rows: [1, 2] }, { label: 'Done', rows: [3, 4] }])
  expect(firstRows(groups, 5)).toEqual(groups.slice(0, 2))
  expect(firstRows(groups, 50)).toEqual(groups)
})
