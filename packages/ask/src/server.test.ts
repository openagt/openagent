import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionQuestion } from '@openagt/sessions'
import type { InboxLine } from '@openagt/agent-driver'
import { pluginsWithSessions } from '@openagt/sessions/testing'
import { rpcHost } from '@openagt/ui/testing'
import { answer } from './server.js'

// The answer the card sends: checked against the question the session waits on, said to the session, and
// taken once.

const ONE: SessionQuestion = { id: 'q1', title: 'Which side?', options: [{ id: 'l', label: 'Left' }, { id: 'r', label: 'Right' }] }
const SEVERAL: SessionQuestion = { id: 'q2', title: 'Which checks?', multi: true, options: [{ id: 'lint', label: 'Lint' }, { id: 'types', label: 'Types' }] }

/** A project whose session `session-1` waits on `open`, and the lines said to it; `refuse` says why a line is not taken. */
function project(root: string, open: SessionQuestion[], refuse?: string) {
  const said: InboxLine[] = []
  const host = rpcHost({ root, plugins: pluginsWithSessions({ questions: async ({ id }) => (id === 'session-1' ? open : []), steer: async ({ id }, line) => {
      if (refuse) throw new Error(refuse)
      assert.equal(id, 'session-1')
      said.push(line)
    } }) })
  return { host, said }
}

test("a pick is said as the option's label, and is what the agent is told", async () => {
  const { host, said } = project('/p/pick', [ONE])
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q1', picked: 'r' }), { ok: true, said: 'You paused to ask: "Which side?". The user chose: Right. Continue with that decision.' })
  assert.deepEqual(said, [{ kind: 'answer', question: 'Which side?', answer: 'Right' }])
})

test('only what the question offers is picked, one option where one is asked', async () => {
  const { host, said } = project('/p/refused', [ONE, SEVERAL])
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q1', picked: 'zzz' }), { ok: false, error: "every pick must be one of the question's options" })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q1', picked: ['l', 'r'] }), { ok: false, error: 'pick exactly one option' })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q1', picked: 'l', words: 'or both' }), { ok: false, error: 'pick exactly one option' })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'gone', picked: 'l' }), { ok: false, error: 'This question is no longer open.' })
  assert.deepEqual(await answer(host, { sessionId: 'session-2', question: 'q1', picked: 'l' }), { ok: false, error: 'This question is no longer open.' })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q2', words: '  ' }), { ok: false, error: 'your own answer is empty' })
  assert.deepEqual(said, [], 'nothing refused is said')
})

test("the person's own words answer as a label does, beside the options a multi-select checked", async () => {
  const { host, said } = project('/p/words', [SEVERAL, ONE])
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q2', picked: ['lint', 'types'], words: 'and the e2e tests' }), {
    ok: true,
    said: 'You paused to ask: "Which checks?". The user chose: Lint, Types, and the e2e tests. Continue with that decision.',
  })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q1', words: 'Neither' }), { ok: true, said: 'You paused to ask: "Which side?". The user chose: Neither. Continue with that decision.' })
  assert.deepEqual(said, [
    { kind: 'answer', question: 'Which checks?', answer: 'Lint, Types, and the e2e tests' },
    { kind: 'answer', question: 'Which side?', answer: 'Neither' },
  ])
})

test('a question takes one answer until the session goes on from it, two at once included; asked again, it takes one more', async () => {
  const open = [ONE]
  const { host, said } = project('/p/once', open)
  const [first, second] = await Promise.all([answer(host, { sessionId: 'session-1', question: 'q1', picked: 'l' }), answer(host, { sessionId: 'session-1', question: 'q1', picked: 'r' })])
  assert.equal(first.ok, true)
  assert.deepEqual(second, { ok: false, error: 'Already answered: Left' })
  // The session went on: its question is closed, and asked again later, it is a question of its own.
  open.splice(0, 1, { ...ONE, id: 'q1-again' })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q1', picked: 'r' }), { ok: false, error: 'This question is no longer open.' })
  assert.equal((await answer(host, { sessionId: 'session-1', question: 'q1-again', picked: 'r' })).ok, true)
  assert.deepEqual(said.map(line => line.kind === 'answer' && line.answer), ['Left', 'Right'])
})

test("a line the session's host does not take is no answer: its words are the refusal, and the question still takes one", async () => {
  const refused = project('/p/elsewhere', [ONE], 'This session is on another-box. Continue it there.')
  assert.deepEqual(await answer(refused.host, { sessionId: 'session-1', question: 'q1', picked: 'l' }), { ok: false, error: 'This session is on another-box. Continue it there.' })
  const taken = project('/p/elsewhere', [ONE])
  assert.equal((await answer(taken.host, { sessionId: 'session-1', question: 'q1', picked: 'l' })).ok, true)
})

test('the questions asked with one are answered with it, and the agent is told every answer at once, and which has none', async () => {
  const CALL: SessionQuestion = { ...ONE, id: 'q3', next: [{ title: 'Who signs up?', options: [{ id: 'a', label: 'Anyone' }] }, SEVERAL] }
  const { host, said } = project('/p/call', [CALL])
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q3', picked: 'l' }), { ok: false, error: 'answer all 3 questions' })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q3', picked: 'l', next: [{ picked: 'a' }, { picked: 'zzz' }] }), { ok: false, error: "every pick must be one of the question's options" })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q3', next: [{}, {}] }), { ok: false, error: 'answer at least one question' })
  const told = 'You paused to ask 3 questions.\n"Which side?": the user chose: Left.\n"Who signs up?": the user did not answer it.\n"Which checks?": the user chose: Lint, Types.\nContinue with those answers.'
  assert.deepEqual(await answer(host, { sessionId: 'session-1', question: 'q3', picked: 'l', next: [{}, { picked: ['lint', 'types'] }] }), { ok: true, said: told })
  assert.deepEqual(said, [{ kind: 'message', text: told }])
})

test('an input that names no session or no question is refused', async () => {
  const { host } = project('/p/input', [ONE])
  assert.deepEqual(await answer(host, { question: 'q1', picked: 'l' } as never), { ok: false, error: 'which session, and which of its questions?' })
  assert.deepEqual(await answer(host, { sessionId: 'session-1', picked: 'l' } as never), { ok: false, error: 'which session, and which of its questions?' })
})
