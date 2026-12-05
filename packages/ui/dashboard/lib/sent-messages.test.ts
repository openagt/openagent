import { describe, expect, test } from 'vitest'
import { restartedPrompt, type RunEvent } from '@openagt/hooks'
import { sentMessages } from './sent-messages.js'

const start = (prompt: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt } })
const steered = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'steered', text } })
const said = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'text', text } })

describe('the messages a session was sent (#2503)', () => {
  test("are its prompts and the messages read between two steps, oldest first, each as sent: never the agent's words, nor the same one twice in a row", () => {
    const events = [start('Fix the login\n'), said('Done.'), steered('also the logout'), start('Now the tests'), start('Now the tests'), said('Ok'), start('Fix the login')]
    expect(sentMessages(events)).toEqual(['Fix the login', 'also the logout', 'Now the tests', 'Fix the login'])
  })

  test("leave out OpenAgent's own prompt to go on after a restart", () => {
    expect(sentMessages([start('Fix the login'), start(restartedPrompt([]))])).toEqual(['Fix the login'])
  })
})
