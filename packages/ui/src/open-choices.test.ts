import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { pendingChoices } from './open-choices.js'
import type { RunEvent } from '@openagt/hooks'

const ASK: RunEvent = { kind: 'choice', id: 'question', title: 'Which way?', options: [{ id: 'a', label: 'Left' }, { id: 'b', label: 'Right' }], recommended: 'a' }
const SAID: RunEvent = { kind: 'driver', event: { type: 'text', text: 'going on' } }

test('a question stays open through the end of a run that ended waiting on it, whole', () => {
  const open = pendingChoices([SAID, ASK, { kind: 'usage', costUsd: 0.1 }, { kind: 'end', ok: false, waiting: true }])
  assert.deepEqual(open, [{ id: 'question', title: 'Which way?', options: [{ id: 'a', label: 'Left' }, { id: 'b', label: 'Right' }], recommended: 'a' }])
})

test('a question closes when the agent goes on, and a later one opens again', () => {
  assert.deepEqual(pendingChoices([ASK, { kind: 'end', ok: false, waiting: true }, SAID]), [])
  assert.equal(pendingChoices([ASK, SAID, { ...ASK, title: 'And now?' } as RunEvent]).at(-1)?.title, 'And now?')
})

test('what the agent’s program loaded, said late, leaves the question open (#2820)', () => {
  assert.equal(pendingChoices([ASK, { kind: 'driver', event: { type: 'loaded', given: [{ label: 'Files', items: [{ name: 'AGENTS.md' }] }] } }, { kind: 'end', ok: false, waiting: true }]).length, 1)
})

test('a run that ends for good takes its question with it: nobody would read the pick (#1359)', () => {
  assert.deepEqual(pendingChoices([ASK, { kind: 'end', ok: false, stopped: true }]), [])
  assert.deepEqual(pendingChoices([ASK, { kind: 'end', ok: true }]), [])
})

test('a recorded resolution closes the question it names, in a run from before the inbox', () => {
  assert.deepEqual(pendingChoices([ASK, { kind: 'choice-resolved', id: 'question', picked: 'a', by: 'user' }]), [])
  assert.equal(pendingChoices([ASK, { kind: 'choice-resolved', id: 'another', picked: 'a', by: 'user' }]).length, 1)
})
