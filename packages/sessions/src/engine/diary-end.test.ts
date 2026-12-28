import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { actedIn } from './diary-end.js'

test('a leg acted when its agent called a tool since it began; its words, a refusal and the legs before it are no act (#3014)', () => {
  const earlier = { kind: 'action', label: 'Bash', detail: 'git status', at: '2026-12-22T17:10:00.000Z' }
  const refused = [
    { kind: 'start', prompt: 'On GitHub, you were handed these…', at: '2026-12-22T17:23:44.000Z' },
    { kind: 'text', text: "Claude Code can't use your Claude subscription", at: '2026-12-22T17:23:47.000Z' },
    { kind: 'error', message: "Claude Code can't use your Claude subscription", at: '2026-12-22T17:23:47.000Z' },
    { kind: 'ended', status: 'failed', at: '2026-12-22T17:23:47.000Z' },
  ]
  assert.equal(actedIn([earlier, ...refused], '2026-12-22T17:23:44.000Z'), false)
  assert.equal(actedIn([earlier, ...refused.slice(0, 1), { kind: 'action', label: 'Bash', detail: 'github comment 3003', at: '2026-12-22T17:24:00.000Z' }], '2026-12-22T17:23:44.000Z'), true)
})
