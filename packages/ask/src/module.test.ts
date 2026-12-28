import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { type AttentionItem, type RunQuestion, type WaitingRun } from '@openagt/hooks'
import { fakeApp, fakeRun } from '@openagt/hooks/testing'
import { sessionStep } from '@openagt/sessions/plugin'
import { runSkills } from '@openagt/skills/plugin'
import ask, { NEEDS_ANSWER, PERSON_ANSWERS } from './module.js'

// The module: its skill, for an agent with no question tool of its own; its step, which has a run
// ask; and what it says waits on the person.

const QUESTION: RunQuestion = { id: '2026-11-19T10:00:00.000Z', title: 'Which database?', options: [{ id: 'opt:0', label: 'SQLite' }, { id: 'opt:1', label: 'Postgres' }] }

test('a plugin kept per project; its skill goes to an agent that has no question tool of its own', async () => {
  assert.equal(ask.plugin?.scope, 'project')
  const skills = runSkills.of(ask)[0]!
  const [skill] = await skills({ agent: { id: 'codex' } })
  assert.equal(skill?.name, 'ask')
  assert.equal(new URL('SKILL.md', skill!.dir).pathname.endsWith('/ask/SKILL.md'), true, 'the skill is the package\'s own SKILL.md')
  assert.deepEqual(await skills({ agent: { id: 'claude-code', ownQuestionTool: true } }), [])
})

test("its step, before the agent's turns, has the run ask: a message ending on the block is a question", async () => {
  const [step] = sessionStep.of(ask)
  assert.ok(step?.at === 'before-agent')
  const ctx = fakeRun()
  await step.run(ctx)
  assert.equal(ctx.asking?.questionIn('Done.'), undefined)
  assert.equal(ctx.asking?.questionIn('```await-choices\n{ "title": "Ship it?", "options": [{ "label": "Yes" }] }\n```')?.title, 'Ship it?')
})

test("its step tells the agent a person answers it: its own program's \"non-interactive\" is not nobody answering; a task that says nobody will answer still stands", async () => {
  const [step] = sessionStep.of(ask)
  const ctx = fakeRun()
  await step!.run(ctx)
  assert.deepEqual(ctx.context, [{ text: PERSON_ANSWERS }])
  assert.match(PERSON_ANSWERS, /^A person reads this session and answers your questions, unless your task says nobody will answer you\./)
  assert.match(PERSON_ANSWERS, /non-interactively: that is how OpenAgent runs it, and does not mean nobody answers\./)
  // What it needs the person to do is a question too: a message that asks it is in no list.
  assert.match(PERSON_ANSWERS, /When you need them to do something \(log in, approve, enter a code\), ask it as a question, never only in a message/)
})

test('a run waiting on a question needs an answer: one item per run, by the question it asks now', async () => {
  const attention = ask.hooks['app.attention']!
  const runs: WaitingRun[] = [
    { id: 'run-1', name: 'Pick a database', endedAt: '2026-11-19T10:00:01.000Z', questions: [{ ...QUESTION, id: 'early', title: 'Earlier?' }, QUESTION] },
    { id: 'run-2', questions: [QUESTION] },
    { id: 'run-3', questions: [] },
  ]
  const items: AttentionItem[] = await attention({ waiting: async () => runs }, fakeApp())
  assert.deepEqual(items, [
    { kind: 'waiting', scope: 'run', run: 'run-1', id: `run-1:${QUESTION.id}`, words: NEEDS_ANSWER, title: 'Pick a database', detail: 'Which database?', mark: 'question', since: '2026-11-19T10:00:01.000Z' },
    { kind: 'waiting', scope: 'run', run: 'run-2', id: `run-2:${QUESTION.id}`, words: NEEDS_ANSWER, title: 'run-2', detail: 'Which database?', mark: 'question' },
  ])
  assert.deepEqual(await attention({}, fakeApp()), [], 'nothing waits where no run is asked about')
})
