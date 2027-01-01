import type { SessionEvent } from '../../../src/log/session-event.js'
import { describe, expect, test } from 'vitest'
import { messageText, replyFooters } from './session-log.js'

const prompt = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
const said = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })
const noChoice = (): undefined => undefined

describe('replyFooters', () => {
  test("a finished turn's last row copies all the agent said in it, one paragraph apart; the last turn only once it ended", () => {
    const rows = [prompt('one'), said('a'), said('b'), prompt('two'), said('c')]
    expect([...replyFooters(rows, messageText, noChoice, false)]).toEqual([[rows[2], 'a\n\nb']])
    expect([...replyFooters(rows, messageText, noChoice, true)]).toEqual([[rows[2], 'a\n\nb'], [rows[4], 'c']])
  })

  test('a turn of thousands of messages is read at once: its words are joined once, not at each message (#2990)', () => {
    const words = 'x'.repeat(400)
    const rows = [prompt('go'), ...Array.from({ length: 20_000 }, (_, at) => said(`${at} ${words}`)), prompt('next')]
    const started = performance.now()
    const footers = replyFooters(rows, messageText, noChoice, true)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(footers.get(rows[20_000]!)?.split('\n\n')).toHaveLength(20_000)
  })
})
