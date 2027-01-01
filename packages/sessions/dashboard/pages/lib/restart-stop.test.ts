import { describe, expect, test } from 'vitest'
import { restartedPrompt } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { restartEnded, restartSaid, restartStops, restartTitle, wentOnFrom, type RestartStop } from './restart-stop.js'

/** What a session paused by an update was told, in the logs of when updates paused them (until #3244). */
const updatedPrompt = (cutOff: string[]): string => restartedPrompt(cutOff).replace('OpenAgent restarted', 'OpenAgent restarted (it was updated)')

const prompt = (text: string, at?: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text }, ...(at !== undefined ? { at } : {}) })
const FROM = 'b429fa098393e8369e5735ae3f767d8c0a063027'
const TO = 'f8c9db516590c68ca548d5fc22b003349a238f92'

describe("OpenAgent's stop to start again, as the chat's card says it", () => {
  test('a paused end is the stop: OpenAgent is away until the prompt it went on with, which is said by the stop, with how long it stood paused', () => {
    const paused: SessionEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'restart' }, at: '2026-12-09T15:33:42.000Z' }
    const before = restartStops([prompt('fix the parser'), paused])
    expect(before.stops.get(paused)).toEqual({ wentOn: false, cutOff: [] })
    expect(before.said.size).toBe(0)

    const back = prompt(restartedPrompt(['pnpm test']), '2026-12-09T15:34:54.000Z')
    const after = restartStops([prompt('fix the parser'), paused, back])
    expect(after.stops.get(paused)).toEqual({ wentOn: true, pausedMs: 72_000, cutOff: ['pnpm test'] })
    expect(after.stops.has(back)).toBe(false)
    expect([...after.said]).toEqual([back])
  })

  test("a prompt OpenAgent went on with whose stop is not among the lines read is the stop's row itself", () => {
    const back: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: restartedPrompt([]), by: { openagent: 'restart' } } }
    const { stops, said } = restartStops([back])
    expect(stops.get(back)).toEqual({ wentOn: true, cutOff: [] })
    expect(said.size).toBe(0)
  })

  test("an update's stop is no row at all, paused or gone on: the rail's Settings gear says the update", () => {
    const paused: SessionEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'update', from: FROM, to: TO }, at: '2026-12-09T15:33:42.000Z' }
    const before = restartStops([prompt('fix the parser'), paused])
    expect(before.stops.size).toBe(0)
    expect([...before.said]).toEqual([paused])

    const back = prompt(updatedPrompt(['pnpm test']), '2026-12-09T15:34:54.000Z')
    const after = restartStops([prompt('fix the parser'), paused, back])
    expect(after.stops.size).toBe(0)
    expect([...after.said]).toEqual([paused, back])
    // Its stop not among the lines read: the prompt alone, no row either.
    const alone = restartStops([back])
    expect(alone.stops.size).toBe(0)
    expect([...alone.said]).toEqual([back])
  })

  test("a session paused before its agent took its own prompt goes on with that prompt: its own row, the stop gone on there, and an update's still no row", () => {
    // Session 2026-12-10T16-01-02-132Z: `/update-tickets` paused by an update before its first turn.
    const command: SessionEvent = { kind: 'driver', event: { type: 'start', prompt: '/update-tickets', by: { openagent: 'scheduler', automation: 'update-tickets' } }, at: '2026-12-10T16:01:09.000Z' }
    const restart: SessionEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'restart' }, at: '2026-12-10T16:01:07.000Z' }
    const restarted = restartStops([restart, command])
    expect(restarted.stops.get(restart)).toEqual({ wentOn: true, pausedMs: 2_000, cutOff: [] })
    expect(restarted.said.size).toBe(0)

    const update: SessionEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'update', from: FROM, to: TO }, at: '2026-12-10T16:01:07.000Z' }
    const updated = restartStops([update, command])
    expect(updated.stops.size).toBe(0)
    expect([...updated.said]).toEqual([update])
  })

  test('the title and the grey line: restarting while away, then restarted, and how long the session stood paused', () => {
    const stop = (wentOn: boolean, pausedMs?: number): RestartStop => ({ wentOn, ...(pausedMs !== undefined ? { pausedMs } : {}), cutOff: [] })
    expect(restartTitle(stop(false))).toBe('Restarting OpenAgent')
    expect(restartTitle(stop(true))).toBe('OpenAgent restarted')
    expect(restartSaid(stop(false))).toBe('The session is paused and will continue by itself.')
    expect(restartSaid(stop(true, 72_000))).toBe('The session was paused for 1m 12s, then continued by itself.')
    // A log that does not say when: no length made up.
    expect(restartSaid(stop(true))).toBe('The session was paused, then continued by itself.')
  })

  test('what the stop ended, short, for the hover of the grey line: nothing when it ended nothing', () => {
    const ended = (cutOff: string[]): string | undefined => restartEnded({ wentOn: true, cutOff })
    expect(ended([])).toBeUndefined()
    expect(ended(['sleep 150 && echo finished'])).toBe('The restart stopped: sleep 150 && echo finished.')
    const long = `pnpm exec vitest run ${'components/'.repeat(10)}EventList.test.tsx`
    expect(ended(['pnpm test:changed', long, 'Review the diff', 'pnpm dev'])).toBe(`The restart stopped: pnpm test:changed; ${long.slice(0, 59)}…; Review the diff and 1 more.`)
  })

  test("the prompt OpenAgent went on with is the one whose turn continues the stopped one's", () => {
    expect(wentOnFrom(prompt(updatedPrompt([])))).toBe(true)
    expect(wentOnFrom(prompt('fix the parser'))).toBe(false)
    expect(wentOnFrom(undefined)).toBe(false)
  })
})
