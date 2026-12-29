import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { RunSummary } from '@openagt/sessions'
import { pluginsWithSessions, runSummary } from '@openagt/sessions/testing'
import { lastActive } from './last-active.js'

test('a project was last active when its newest session was (#645), and never with no session', async () => {
  const of = (runs: RunSummary[]) => lastActive({ id: 'shop', name: 'shop', dir: '/shop' }, { plugins: pluginsWithSessions({ list: async () => runs }) })
  assert.equal(await of([runSummary({ id: 'b', endedAt: '2026-07-12T00:00:00.000Z' }), runSummary({ id: 'a', endedAt: '2026-07-10T00:00:00.000Z' })]), '2026-07-12T00:00:00.000Z')
  assert.equal(await of([]), undefined)
})
