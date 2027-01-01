import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { buildAtWork, projectsAtWork } from './at-work.js'
import type { ProjectRef } from '@openagt/plugins'
import type { AgentMeta } from '../rows/row.js'

const AT = '2026-07-13T12:00:00Z'
const project = (id: string): ProjectRef => ({ id, name: id, dir: `/${id}` })
const session = (id: string, over: Partial<AgentMeta> = {}): AgentMeta => ({ status: 'running', id, startedAt: AT, promptedAt: AT, updatedAt: AT, intent: id, ...over })
const none = async (): Promise<AgentMeta[]> => []

test('only the sessions at work are listed, the most recently updated first, and a project that cannot be read has none', async () => {
  const sessions: Record<string, AgentMeta[]> = {
    a: [session('api', { updatedAt: '2026-07-13T10:00:00Z' })],
    b: [session('finished', { status: 'done', updatedAt: '2026-07-13T11:00:00Z' })],
    c: [session('ui', { updatedAt: '2026-07-13T12:00:00Z' })],
  }
  const active = await buildAtWork([project('a'), project('b'), project('c'), project('gone')], {
    agents: async ({ id }) => sessions[id] ?? Promise.reject(new Error('unreadable')),
    sessions: none,
  })
  assert.deepEqual(active.map(agent => [agent.projectId, agent.intent]), [['c', 'ui'], ['a', 'api']])
})

test('the sessions at work on this computer are listed, and none another computer runs on its own (#1648)', async () => {
  const active = await buildAtWork([project('a')], {
    agents: async () => [session('mine', { host: 'this-mac' }), session('theirs', { host: 'rom-thinkpad-x280' }), session('unknown')],
    sessions: none,
    host: 'this-mac',
  })
  assert.deepEqual(active.map(agent => agent.agentId), ['mine', 'unknown'])
})

test('a session in the lists of two projects is listed once, in the first', async () => {
  const active = await buildAtWork([project('a'), project('b')], { agents: async () => [session('shared')], sessions: none })
  assert.deepEqual(active.map(agent => agent.projectId), ['a'])
})

test('a session at work says the coding agent and the account it is on, once its record does', async () => {
  const active = await buildAtWork([project('a')], { agents: async () => [session('on', { driver: 'codex', codingAccount: 'Dani' }), session('starting')], sessions: none })
  assert.deepEqual(active.map(agent => [agent.agentId, agent.driver, agent.codingAccount]), [['on', 'codex', 'Dani'], ['starting', undefined, undefined]])
})

test('a session with no project is listed, named by the projects it has a copy of, and is at work in each of them', async () => {
  const active = await buildAtWork([project('vike')], {
    agents: async () => [session('own')],
    sessions: async () => [session('copy', { under: [{ id: 'vike', name: 'vike' }, { id: 'telefunc', name: 'telefunc' }] }), session('alone'), session('ended', { status: 'done' })],
  })
  assert.deepEqual(
    active.map(agent => [agent.projectId, agent.projectName, agent.agentId]),
    [
      ['vike', 'vike', 'own'],
      ['session', 'vike, telefunc', 'copy'],
      ['session', '', 'alone'],
    ],
  )
  assert.deepEqual(projectsAtWork(active), ['vike', 'session', 'telefunc'])
})
