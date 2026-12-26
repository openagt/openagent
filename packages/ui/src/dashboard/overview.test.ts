import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { buildOverview } from './overview.js'
import type { ProjectSummary } from './projects.js'
import type { AgentMeta } from '../store/index.js'

const project = (id: string, path: string): ProjectSummary => ({ id, path, addedAt: '2026-01-01T00:00:00.000Z', name: id })

const meta = (status: AgentMeta['status'], intent: string, updatedAt: string): AgentMeta =>
  ({ version: 1, status, id: 'r', startedAt: updatedAt, promptedAt: updatedAt, updatedAt, intent }) as AgentMeta

test('buildOverview surfaces only running runs, most-recently-updated first', async () => {
  const metas: Record<string, AgentMeta> = {
    '/a': meta('running', 'build the API', '2026-07-13T10:00:00Z'),
    '/b': meta('done', 'finished thing', '2026-07-13T11:00:00Z'),
    '/c': meta('running', 'build the UI', '2026-07-13T12:00:00Z'),
  }
  const overview = await buildOverview([project('a', '/a'), project('b', '/b'), project('c', '/c')], {
    agents: async project => (metas[project.path] ? [{ ...metas[project.path]!, id: project.id }] : []),
  })
  assert.deepEqual(
    overview.active.map(r => ({ id: r.projectId, intent: r.intent })),
    [
      { id: 'c', intent: 'build the UI' }, // newer updatedAt first
      { id: 'a', intent: 'build the API' },
    ],
  )
})

test('buildOverview lists recent projects newest-first (capped at 5), by their newest run', async () => {
  const projects = Array.from({ length: 7 }, (_, i) => project(`p${i}`, `/p${i}`))
  const day = (path: string): string => `2026-07-${String(10 + Number(path.slice(2))).padStart(2, '0')}T00:00:00Z`
  const overview = await buildOverview(projects, { agents: async ({ path }) => [{ ...meta('done', 'an older one', '2026-07-01T00:00:00Z'), id: `${path}-old` }, { ...meta('done', 'the newest', day(path)), id: path }] })
  assert.equal(overview.active.length, 0)
  assert.deepEqual(
    overview.recent.map(r => [r.projectId, r.lastActivityAt]),
    [
      ['p6', '2026-07-16T00:00:00Z'], // newest-first, top 5
      ['p5', '2026-07-15T00:00:00Z'],
      ['p4', '2026-07-14T00:00:00Z'],
      ['p3', '2026-07-13T00:00:00Z'],
      ['p2', '2026-07-12T00:00:00Z'],
    ],
  )
})

test('buildOverview omits projects with no run, and one whose runs cannot be read, from recent', async () => {
  const overview = await buildOverview([project('a', '/a'), project('b', '/b'), project('c', '/c')], {
    agents: async ({ path }) => {
      if (path === '/c') throw new Error('unreadable')
      return path === '/b' ? [meta('done', 'one', '2026-07-13T00:00:00Z')] : []
    },
  })
  assert.deepEqual(overview.recent.map(r => r.projectId), ['b'])
})

const agent = (id: string, startedAt: string): AgentMeta =>
  ({ version: 1, status: 'done', id, startedAt, promptedAt: startedAt, updatedAt: startedAt }) as AgentMeta

test('buildOverview lists a run at work on a host beside this computer\'s, and says which (#1668, #2394)', async () => {
  const run = (id: string, over: Partial<AgentMeta>): AgentMeta =>
    ({ version: 1, status: 'running', id, startedAt: '2026-11-19T10:00:00Z', updatedAt: '2026-11-19T10:00:00Z', intent: id, ...over }) as AgentMeta
  // Two projects sharing one archive (a clone of the repository) list each run once.
  const overview = await buildOverview([project('a', '/a'), project('b', '/b')], {
    agents: async () => [run('on-the-web', { target: 'web' }), run('on-actions', { target: 'actions' }), run('ended', { target: 'web', status: 'done' }), run('here', {})],
  })
  assert.deepEqual(
    overview.active.map(r => ({ id: r.agentId, host: r.host, project: r.projectId })),
    [
      { id: 'on-the-web', host: 'web', project: 'a' },
      { id: 'on-actions', host: 'actions', project: 'a' },
      { id: 'here', host: undefined, project: 'a' },
    ],
  )
})

test('buildOverview lists the runs at work on this computer, and none another computer runs on its own (#1648)', async () => {
  const at = '2026-07-13T12:00:00Z'
  const run = (id: string, over: Partial<AgentMeta> = {}): AgentMeta => ({ status: 'running', id, startedAt: at, updatedAt: at, intent: id, ...over }) as AgentMeta
  const overview = await buildOverview([project('a', '/a')], {
    agents: async () => [run('mine', { host: 'this-mac' }), run('theirs', { host: 'rom-thinkpad-x280' }), run('unknown'), run('their-cloud', { host: 'rom-thinkpad-x280', target: 'web' })],
    host: 'this-mac',
  })
  assert.deepEqual(
    overview.active.map(r => ({ id: r.agentId, computer: r.computer })),
    [
      { id: 'mine', computer: undefined },
      { id: 'unknown', computer: undefined },
      { id: 'their-cloud', computer: { name: 'rom-thinkpad-x280' } },
    ],
  )
})

test('buildOverview lists a session with no project at work, named by the projects it has a copy of, and listed once', async () => {
  const at = '2026-07-13T12:00:00Z'
  const run = (id: string, over: Partial<AgentMeta> = {}): AgentMeta => ({ status: 'running', id, startedAt: at, updatedAt: at, intent: id, ...over }) as AgentMeta
  const overview = await buildOverview([project('vike', '/vike')], {
    agents: async () => [run('own')],
    sessions: async () => [run('copy', { under: [{ id: 'vike', name: 'vike' }] }), run('alone'), run('ended', { status: 'done' })],
  })
  assert.deepEqual(
    overview.active.map(r => ({ projectId: r.projectId, project: r.projectName, id: r.agentId, under: r.under })),
    [
      { projectId: 'vike', project: 'vike', id: 'own', under: undefined },
      { projectId: 'session', project: 'vike', id: 'copy', under: [{ id: 'vike', name: 'vike' }] },
      { projectId: 'session', project: '', id: 'alone', under: undefined },
    ],
  )
})
