import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { buildActivity } from './activity.js'
import type { ProjectRef } from '@openagt/plugins'
import type { SessionMeta } from '../rows/row.js'

const project = (id: string, dir: string): ProjectRef => ({ id, name: id, dir })

const session = (over: Partial<SessionMeta> = {}): SessionMeta => ({
  status: 'running',
  id: 'r1',
  startedAt: '2026-07-16T00:00:00Z',
  promptedAt: '2026-07-16T00:00:00Z',
  updatedAt: '2026-07-16T00:00:00Z',
  ...over,
})

test('buildActivity maps a running session to started and a terminal session to finished', async () => {
  const agentsByPath: Record<string, SessionMeta[]> = {
    '/a': [session({ id: 'r1', status: 'running', intent: 'add cart', updatedAt: '2026-07-16T03:00:00Z' })],
    '/b': [session({ id: 'r2', status: 'done', intent: 'fix login', updatedAt: '2026-07-16T01:00:00Z' })],
  }
  const readSessions = async ({ dir }: ProjectRef): Promise<SessionMeta[]> => agentsByPath[dir] ?? []
  const { items } = await buildActivity([project('a', '/a'), project('b', '/b')], { readSessions })

  // Newest first.
  assert.deepEqual(
    items.map(i => ({ project: i.projectId, kind: i.kind, title: i.title, status: i.status })),
    [
      { project: 'a', kind: 'started', title: 'add cart', status: undefined },
      { project: 'b', kind: 'finished', title: 'fix login', status: 'done' },
    ],
  )
})

test('buildActivity carries the terminal status so a stop reads differently from a done', async () => {
  const readSessions = async (): Promise<SessionMeta[]> => [session({ status: 'stopped', updatedAt: '2026-07-16T02:00:00Z' })]
  const { items } = await buildActivity([project('a', '/a')], { readSessions })
  assert.deepEqual({ kind: items[0]!.kind, status: items[0]!.status }, { kind: 'finished', status: 'stopped' })
})

test('a session paused while OpenAgent restarts has not ended: it is told neither as finished, nor as started again once it goes on', async () => {
  const { items } = await buildActivity([project('a', '/a')], { readSessions: async () => [session({ status: 'paused' })] })
  assert.deepEqual({ kind: items[0]!.kind, status: items[0]!.status }, { kind: 'started', status: undefined })
})

test('buildActivity emits one item per session across a project history', async () => {
  const readSessions = async (): Promise<SessionMeta[]> => [
    session({ id: 'live', status: 'running', updatedAt: '2026-07-16T05:00:00Z' }),
    session({ id: 'old', status: 'done', updatedAt: '2026-07-15T00:00:00Z' }),
  ]
  const { items } = await buildActivity([project('a', '/a')], { readSessions })
  assert.deepEqual(items.map(i => [i.sessionId, i.kind]), [['live', 'started'], ['old', 'finished']])
})

test('buildActivity caps each project to the most recent sessions', async () => {
  const many = Array.from({ length: 30 }, (_, i) =>
    session({ id: `r${i}`, status: 'done', updatedAt: `2026-07-16T00:${String(i).padStart(2, '0')}:00Z` }),
  )
  const readSessions = async (): Promise<SessionMeta[]> => many
  const { items } = await buildActivity([project('a', '/a')], { readSessions })
  assert.equal(items.length, 20)
})

test('buildActivity skips a project whose session read throws, and does not call it read (#1623)', async () => {
  const readSessions = async ({ dir }: ProjectRef): Promise<SessionMeta[]> => {
    if (dir === '/boom') throw new Error('disk exploded')
    return [session({ id: 'ok', status: 'done' })]
  }
  const { items, whole } = await buildActivity([project('boom', '/boom'), project('ok', '/ok')], { readSessions })
  assert.deepEqual(items.map(i => i.projectId), ['ok'])
  assert.deepEqual(whole, ['ok'])
})

test('buildActivity calls a project read when it has no sessions at all (#1623)', async () => {
  const readSessions = async (): Promise<SessionMeta[]> => []
  const { items, whole } = await buildActivity([project('fresh', '/fresh')], { readSessions })
  assert.deepEqual(items, [])
  assert.deepEqual(whole, ['fresh'])
})

