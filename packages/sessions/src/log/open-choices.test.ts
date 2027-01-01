import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { pendingChoices } from './open-choices.js'
import { eventsOf } from '../reads/session-events.js'
import type { AnyDiaryLine } from '../record.js'
import type { SessionEvent } from './session-event.js'

const ASK: SessionEvent = { kind: 'choice', id: 'question', title: 'Which way?', options: [{ id: 'a', label: 'Left' }, { id: 'b', label: 'Right' }], recommended: 'a' }
const SAID: SessionEvent = { kind: 'driver', event: { type: 'text', text: 'going on' } }

test('a question stays open through the end of a session that ended waiting on it, whole', () => {
  const open = pendingChoices([SAID, ASK, { kind: 'usage', costUsd: 0.1 }, { kind: 'end', ok: false, waiting: true }])
  assert.deepEqual(open, [{ id: 'question', title: 'Which way?', options: [{ id: 'a', label: 'Left' }, { id: 'b', label: 'Right' }], recommended: 'a' }])
})

test('a question closes when the agent goes on, and a later one opens again', () => {
  assert.deepEqual(pendingChoices([ASK, { kind: 'end', ok: false, waiting: true }, SAID]), [])
  assert.equal(pendingChoices([ASK, SAID, { ...ASK, title: 'And now?' } as SessionEvent]).at(-1)?.title, 'And now?')
})

test('what the agent’s program loaded, said late, leaves the question open (#2820)', () => {
  assert.equal(pendingChoices([ASK, { kind: 'driver', event: { type: 'loaded', given: [{ label: 'Files', items: [{ name: 'AGENTS.md' }] }] } }, { kind: 'end', ok: false, waiting: true }]).length, 1)
})

test('a message queued behind the question, taken back, leaves the question open', () => {
  assert.equal(pendingChoices([ASK, { kind: 'end', ok: false, waiting: true }, { kind: 'driver', event: { type: 'unqueued', id: 'q1' } }]).length, 1)
})

test('a session that ends for good takes its question with it: nobody would read the pick (#1359)', () => {
  assert.deepEqual(pendingChoices([ASK, { kind: 'end', ok: false, stopped: true }]), [])
  assert.deepEqual(pendingChoices([ASK, { kind: 'end', ok: true }]), [])
})

test('a recorded resolution closes the question it names, in a session from before the inbox', () => {
  assert.deepEqual(pendingChoices([ASK, { kind: 'choice-resolved', id: 'question', picked: 'a', by: 'user' }]), [])
  assert.equal(pendingChoices([ASK, { kind: 'choice-resolved', id: 'another', picked: 'a', by: 'user' }]).length, 1)
})

test("a session's second question has an id of its own: each question is the one asked at its own line", () => {
  // What waits on the person is known by it: a second question under the first one's id was announced to nobody.
  const ids = (lines: AnyDiaryLine[]): string[] => pendingChoices(eventsOf(lines)).map(choice => choice.id)
  const first = { kind: 'question', title: 'Which way?', options: [{ id: 'a', label: 'Left' }], at: '2026-11-15T10:00:00.000Z' }
  const second = { kind: 'question', title: 'Which colour?', options: [{ id: 'b', label: 'Blue' }], at: '2026-11-15T10:05:00.000Z' }
  const answered = [first, { kind: 'said', text: 'Going left.', at: '2026-11-15T10:01:00.000Z' }]
  const asked = ids([first])
  assert.equal(asked.length, 1)
  assert.deepEqual(ids(answered), [])
  const again = ids([...answered, second])
  assert.equal(again.length, 1)
  assert.notEqual(again[0], asked[0])
})

test('an agent idle on a command in the background, its last message asking the person for something, asked no question', () => {
  // A session said "Needs answer" with no question: its summary named the sidebar's "Waiting on you", and a leftover command kept it running.
  const said: SessionEvent[] = [
    { kind: 'driver', event: { type: 'start', prompt: 'Fix the flaky test' } },
    { kind: 'driver', event: { type: 'text', text: "Done: the fix is in #2800. **Waiting on you**: once you approve, it merges. You'll need to sign in to GitHub first." } },
    { kind: 'driver', event: { type: 'background', tasks: [{ id: 'b1', since: '2026-12-14T18:09:00.000Z', command: 'until gh pr checks 2800; do sleep 30; done' }] } },
  ]
  assert.deepEqual(pendingChoices(said), [])
})
