import { describe, expect, test } from 'vitest'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { queuedInLog } from './queued-log.js'

const start = (prompt: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt } })
const queued = (id: string, text: string): SessionEvent => ({ kind: 'driver', event: { type: 'queued', id, text } })
const unqueued = (id: string): SessionEvent => ({ kind: 'driver', event: { type: 'unqueued', id } })
const end = (how: Partial<Extract<SessionEvent, { kind: 'end' }>> = {}): SessionEvent => ({ kind: 'end', ok: true, ...how })
const texts = (events: SessionEvent[]) => queuedInLog(events).queued.map(one => `${one.id}: ${one.text}`)

describe('the messages a session holds for its turn\'s end, by its log', () => {
  test('each from its queued line, said again whole when its group joined it, until taken back, read between two steps or sent as a prompt', () => {
    const events = [start('go'), queued('a', 'First'), queued('b', 'Second'), queued('c', 'Third'), queued('a', 'First\n\nand more')]
    expect(texts(events)).toEqual(['a: First\n\nand more', 'b: Second', 'c: Third'])
    expect(texts([...events, unqueued('b'), { kind: 'driver', event: { type: 'steered', text: 'Third', id: 'c' } }])).toEqual(['a: First\n\nand more'])
    // A prompt says no id: its words are the message it sent.
    expect(texts([...events, start('Second')])).toEqual(['a: First\n\nand more', 'c: Third'])
    expect([...queuedInLog([...events, unqueued('b')]).said].sort()).toEqual(['a', 'b', 'c'])
  })

  test("a leg's end keeps them only while the session waits on its question or pauses for a restart", () => {
    const events = [start('go'), queued('a', 'After')]
    expect(texts([...events, end({ waiting: true })])).toEqual(['a: After'])
    expect(texts([...events, end({ ok: false, paused: true })])).toEqual(['a: After'])
    // A stopped session sends none.
    expect(texts([...events, end({ ok: false, stopped: true })])).toEqual([])
    expect(texts([...events, end({ ok: false })])).toEqual([])
  })
})
