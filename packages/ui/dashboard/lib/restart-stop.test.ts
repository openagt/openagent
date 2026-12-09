import { describe, expect, test } from 'vitest'
import { restartedPrompt, type RunEvent } from '@openagt/hooks'
import { restartEnded, restartSaid, restartStops, restartTitle, wentOnFrom, type RestartStop } from './restart-stop.js'

const prompt = (text: string, at?: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt: text }, ...(at !== undefined ? { at } : {}) })
const FROM = 'b429fa098393e8369e5735ae3f767d8c0a063027'
const TO = 'f8c9db516590c68ca548d5fc22b003349a238f92'

describe("OpenAgent's stop to start again, as the chat's card says it", () => {
  test('a paused end is the stop: OpenAgent is away until the prompt it went on with, which is said by the stop, with how long it stood paused', () => {
    const paused: RunEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'update', from: FROM, to: TO }, at: '2026-12-09T15:33:42.000Z' }
    const before = restartStops([prompt('fix the parser'), paused])
    expect(before.stops.get(paused)).toEqual({ updated: true, commits: { from: FROM, to: TO }, wentOn: false, cutOff: [] })
    expect(before.said.size).toBe(0)

    const back = prompt(restartedPrompt(['pnpm test'], true), '2026-12-09T15:34:54.000Z')
    const after = restartStops([prompt('fix the parser'), paused, back])
    expect(after.stops.get(paused)).toEqual({ updated: true, commits: { from: FROM, to: TO }, wentOn: true, pausedMs: 72_000, cutOff: ['pnpm test'] })
    expect(after.stops.has(back)).toBe(false)
    expect([...after.said]).toEqual([back])
  })

  test("a prompt OpenAgent went on with whose stop is not among the lines read is the stop's row itself, its commits from its own line", () => {
    const back: RunEvent = { kind: 'driver', event: { type: 'start', prompt: restartedPrompt([], true), by: { openagent: 'update', from: FROM, to: TO } } }
    const { stops, said } = restartStops([back])
    expect(stops.get(back)).toEqual({ updated: true, commits: { from: FROM, to: TO }, wentOn: true, cutOff: [] })
    expect(said.size).toBe(0)
  })

  test("a person's message after a pause does not take its place: the stop waits on OpenAgent's own prompt", () => {
    const paused: RunEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'restart' } }
    const { stops, said } = restartStops([paused, prompt('and the docs too')])
    expect(stops.get(paused)).toEqual({ updated: false, commits: {}, wentOn: false, cutOff: [] })
    expect(said.size).toBe(0)
  })

  test('the title and the grey line: updating or restarting while away, then updated or restarted, and how long the session stood paused', () => {
    const stop = (updated: boolean, wentOn: boolean, pausedMs?: number): RestartStop => ({ updated, commits: {}, wentOn, ...(pausedMs !== undefined ? { pausedMs } : {}), cutOff: [] })
    expect(restartTitle(stop(true, false))).toBe('Updating OpenAgent')
    expect(restartTitle(stop(true, true))).toBe('OpenAgent updated')
    expect(restartTitle(stop(false, false))).toBe('Restarting OpenAgent')
    expect(restartTitle(stop(false, true))).toBe('OpenAgent restarted')
    expect(restartSaid(stop(true, false))).toBe('The session is paused and goes on by itself.')
    expect(restartSaid(stop(true, true, 72_000))).toBe('The session paused for 1m 12s and went on by itself.')
    // A log that does not say when: no length made up.
    expect(restartSaid(stop(false, true))).toBe('The session paused and went on by itself.')
  })

  test('what the stop ended, short, for the hover of the grey line: nothing when it ended nothing', () => {
    const ended = (cutOff: string[]): string | undefined => restartEnded({ updated: true, commits: {}, wentOn: true, cutOff })
    expect(ended([])).toBeUndefined()
    expect(ended(['sleep 150 && echo finished'])).toBe('It ended sleep 150 && echo finished.')
    const long = `pnpm exec vitest run ${'components/'.repeat(10)}EventList.test.tsx`
    expect(ended(['pnpm test:changed', long, 'Review the diff', 'pnpm dev'])).toBe(`It ended pnpm test:changed; ${long.slice(0, 59)}…; Review the diff and 1 more.`)
  })

  test("the prompt OpenAgent went on with is the one whose turn continues the stopped one's", () => {
    expect(wentOnFrom(prompt(restartedPrompt([], true)))).toBe(true)
    expect(wentOnFrom(prompt('fix the parser'))).toBe(false)
    expect(wentOnFrom(undefined)).toBe(false)
  })
})
