import { describe, expect, test } from 'vitest'
import { restartedPrompt } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { sentMessages } from './sent-messages.js'

const start = (prompt: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt } })
const steered = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'steered', text } })
const said = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })

describe('the messages a session was sent (#2503)', () => {
  test("are its prompts and the messages read between two steps, oldest first, each as sent: never the agent's words, nor the same one twice in a row", () => {
    const events = [start('Fix the login\n'), said('Done.'), steered('also the logout'), start('Now the tests'), start('Now the tests'), said('Ok'), start('Fix the login')]
    expect(sentMessages({ sent: [], events })).toEqual(['Fix the login', 'also the logout', 'Now the tests', 'Fix the login'])
  })

  test("leave out OpenAgent's own prompt to go on after a restart", () => {
    expect(sentMessages({ sent: [], events: [start('Fix the login'), start(restartedPrompt([]))] })).toEqual(['Fix the login'])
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
