import { describe, expect, test } from 'vitest'
import { byField, restartedPrompt, type By } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { sentMessages } from './sent-messages.js'

const start = (prompt: string, by?: By): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt, ...byField(by) } })
const steered = (text: string, by?: By): SessionEvent => ({ kind: 'driver', event: { type: 'steered', text, ...byField(by) } })
const said = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })

describe('the messages a session was sent (#2503)', () => {
  test("are its prompts and the messages read between two steps, oldest first, each as sent: never the agent's words, nor the same one twice in a row", () => {
    const events = [start('Fix the login\n'), said('Done.'), steered('also the logout'), start('Now the tests'), start('Now the tests'), said('Ok'), start('Fix the login')]
    expect(sentMessages({ sent: [], events })).toEqual(['Fix the login', 'also the logout', 'Now the tests', 'Fix the login'])
  })

  test("leave out OpenAgent's own prompt to go on after a restart", () => {
    expect(sentMessages({ sent: [], events: [start('Fix the login'), start(restartedPrompt([]))] })).toEqual(['Fix the login'])
  })

  test("leave out the scheduler's: the prompt it started the session with, and what it brought later, before the lines held too; a teammate's stay (#3474)", () => {
    const scheduler: By = { openagent: 'scheduler', automation: 'reply', for: 'ana' }
    const ana: By = { login: 'ana' }
    const sent = [
      { at: 0, turn: 1, text: '/reply', by: scheduler },
      { at: 4, text: 'ok 1B', by: ana },
      { at: 9, turn: 2, text: 'New on your pull request #5: the check "test" failed.', by: scheduler },
    ]
    const events = [start('Now the tests', ana), steered('New on your pull request #5: it was merged.', scheduler), start('New on your issue #4.', scheduler), start('Now the tests')]
    expect(sentMessages({ sent, events })).toEqual(['ok 1B', 'Now the tests'])
  })

  test("in a long session whose page holds only its end, are every message from the start, as the jump list names them: the ones before the lines held first", () => {
    const sent = [
      { at: 0, turn: 1, text: 'Fix the login', answer: 'Done.' },
      { at: 4, text: 'also the logout' },
      { at: 9, turn: 2, text: restartedPrompt([]) },
      { at: 30, turn: 3, text: 'Now the tests' },
    ]
    expect(sentMessages({ sent, events: [said('Tests pass.'), start('Now the tests'), start('open PR now')] })).toEqual(['Fix the login', 'also the logout', 'Now the tests', 'open PR now'])
  })
})
