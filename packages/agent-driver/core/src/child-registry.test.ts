import '../../../../scripts/only-by-test-node.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { killTree } from './child-registry.js'

// `process.kill` is stood in for: a guard that let a pid through must never reach a real signal.
test('killTree signals the group a child leads, and never one of a pid no child can have: -1 is every process of the user, -0 our own group', t => {
  const sent: [number, string | number | undefined][] = []
  t.mock.method(process, 'kill', (pid: number, signal?: string | number) => (sent.push([pid, signal]), true))
  for (const pid of [1, 0, -1, -4242, Number.NaN, 1.5]) killTree(pid, 'SIGKILL')
  assert.deepEqual(sent, [])
  killTree(4242, 'SIGTERM')
  assert.deepEqual(sent, [[-4242, 'SIGTERM']])
})
