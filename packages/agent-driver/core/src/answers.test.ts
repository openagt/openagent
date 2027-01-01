import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { answeredQuestion, answersPrompt, continuationPrompt } from './answers.js'

// The sentences an answer goes back to the agent as, read back by whoever shows the session's prompts.

test('the continuation prompt names the question and the answer', () => {
  assert.equal(continuationPrompt('Ship it?', 'Approve'), 'You paused to ask: "Ship it?". The user chose: Approve. Continue with that decision.')
})

test('a prompt that answers a question reads back as the question and its answer', () => {
  assert.deepEqual(answeredQuestion(continuationPrompt('Which color?', 'Red')), { question: 'Which color?', answer: 'Red' })
  assert.equal(answeredQuestion('Make it red.'), undefined)
})

test('the questions asked at once are answered in one prompt, which reads back as every question and its answer', () => {
  const said = answersPrompt([{ question: 'How do people sign in?', answer: 'Email link' }, { question: 'Who can sign up?' }, { question: 'Which fields?', answer: 'Title, Time' }])
  assert.equal(said, 'You paused to ask 3 questions.\n"How do people sign in?": the user chose: Email link.\n"Who can sign up?": the user did not answer it.\n"Which fields?": the user chose: Title, Time.\nContinue with those answers.')
  assert.deepEqual(answeredQuestion(said), { question: 'How do people sign in?', answer: 'Email link', next: [{ question: 'Who can sign up?' }, { question: 'Which fields?', answer: 'Title, Time' }] })
  // A line break in a question or an answer is no end of it.
  const long = [{ question: 'Which one?\nA or B', answer: 'B' }, { question: 'Why?', answer: 'It is short.\nAnd fast.' }]
  assert.deepEqual(answeredQuestion(answersPrompt(long)), { ...long[0], next: [long[1]] })
  // One answer is said as it always was.
  assert.equal(answersPrompt([{ question: 'Ship it?', answer: 'Approve' }]), continuationPrompt('Ship it?', 'Approve'))
})
