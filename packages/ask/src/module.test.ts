import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionQuestion } from '@openagt/sessions'
import { fakeApp } from '@openagt/ui/testing'
import { fakeSession, pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import ask, { NEEDS_ANSWER, PERSON_ANSWERS } from './module.js'

// The module: its skill, for an agent with no question tool of its own; its step, which has a session
// ask; and what it says waits on the person.

const QUESTION: SessionQuestion = { id: '2026-11-19T10:00:00.000Z', title: 'Which database?', options: [{ id: 'opt:0', label: 'SQLite' }, { id: 'opt:1', label: 'Postgres' }] }

test('a plugin kept per project; its skill goes to an agent that has no question tool of its own', async () => {
  assert.equal(ask.plugin?.scope, 'project')
  const skills = ask.skills.sessionSkills!
  const [skill] = await skills({ agent: { id: 'codex' } })
  assert.equal(skill?.name, 'ask')
  assert.equal(new URL('SKILL.md', skill!.dir).pathname.endsWith('/ask/SKILL.md'), true, 'the skill is the package\'s own SKILL.md')
  assert.deepEqual(await skills({ agent: { id: 'claude-code', ownQuestionTool: true } }), [])
})

test("its step, before the agent's turns, has the session ask: a message ending on the block is a question", async () => {
  const ctx = fakeSession()
  await ask.sessions.beforeAgent!(ctx)
  assert.equal(ctx.asking?.questionIn('Done.'), undefined)
  assert.equal(ctx.asking?.questionIn('```await-choices\n{ "title": "Ship it?", "options": [{ "label": "Yes" }] }\n```')?.title, 'Ship it?')
})

test("its step tells the agent a person answers it: its own program's \"non-interactive\" is not nobody answering; a task that says nobody will answer still stands", async () => {
  const ctx = fakeSession()
  await ask.sessions.beforeAgent!(ctx)
  assert.deepEqual(ctx.context, [{ text: PERSON_ANSWERS }])
  assert.match(PERSON_ANSWERS, /^A person reads this session and answers your questions, unless your task says nobody will answer you\./)
  assert.match(PERSON_ANSWERS, /non-interactively: that is how OpenAgent runs it, and does not mean nobody answers\./)
  // What it needs the person to do is a question too: a message that asks it is in no list.
  assert.match(PERSON_ANSWERS, /When you need them to do something \(sign in, approve, enter a code\), ask it as a question, never only in a message/)
})

test('a session waiting on a question needs an answer: one item per session, by the question it asks now, the newest first; those read only where what waits is asked for', async () => {
  const attention = ask.ui.attention!
  const read: string[] = []
  const questions: Record<string, SessionQuestion[]> = { 'session-1': [{ ...QUESTION, id: 'early', title: 'Earlier?' }, QUESTION], 'session-2': [QUESTION], 'session-3': [] }
  const app = fakeApp({
    plugins: pluginsWithSessions({
      list: async () => [
        sessionSummary({ id: 'session-1', status: 'waiting', title: 'Pick a database', startedAt: '2026-11-19T09:00:00.000Z', endedAt: '2026-11-19T10:00:01.000Z' }),
        sessionSummary({ id: 'session-2', status: 'waiting', startedAt: '2026-11-19T09:30:00.000Z', endedAt: '2026-11-19T09:40:00.000Z' }),
        sessionSummary({ id: 'session-3', status: 'waiting' }),
        sessionSummary({ id: 'its log is gone', status: 'waiting' }),
        sessionSummary({ id: 'works', status: 'working' }),
      ],
      questions: async ({ id }) => (read.push(id), questions[id] ?? Promise.reject(new Error('no log'))),
    }),
  })
  assert.deepEqual(await attention({ waiting: true }, app), [
    { kind: 'waiting', scope: 'session', session: 'session-2', id: `session-2:${QUESTION.id}`, words: NEEDS_ANSWER, title: 'session-2', detail: 'Which database?', mark: 'question', since: '2026-11-19T09:40:00.000Z' },
    { kind: 'waiting', scope: 'session', session: 'session-1', id: `session-1:${QUESTION.id}`, words: NEEDS_ANSWER, title: 'Pick a database', detail: 'Which database?', mark: 'question', since: '2026-11-19T10:00:01.000Z' },
  ])
  assert.equal(read.includes('works'), false, "only the waiting sessions' questions are read")
  read.length = 0
  assert.deepEqual(await attention({}, app), [])
  assert.deepEqual(read, [])
})

test('sessions that cannot be read are no sessions that wait: it fails', async () => {
  const app = fakeApp({ plugins: pluginsWithSessions({ list: async () => Promise.reject(new Error('disk gone')) }) })
  await assert.rejects(async () => ask.ui.attention!({ waiting: true }, app), /disk gone/)
})
