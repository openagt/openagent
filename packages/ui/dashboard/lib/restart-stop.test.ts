import { describe, expect, test } from 'vitest'
import { restartedPrompt, type RunEvent } from '@openagt/hooks'
import { restartEnded, restartLine, restartStops, wentOnFrom } from './restart-stop.js'

const prompt = (text: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })

describe("OpenAgent's stop to start again, as the chat says it", () => {
  test('a paused end is the stop: OpenAgent is away until the prompt it went on with, which is said by the stop', () => {
    const paused: RunEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'update' } }
    const before = restartStops([prompt('fix the parser'), paused])
    expect(before.stops.get(paused)).toEqual({ updated: true, wentOn: false, cutOff: [] })
    expect(before.said.size).toBe(0)

    const back = prompt(restartedPrompt(['pnpm test'], true))
    const after = restartStops([prompt('fix the parser'), paused, back])
    expect(after.stops.get(paused)).toEqual({ updated: true, wentOn: true, cutOff: ['pnpm test'] })
    expect(after.stops.has(back)).toBe(false)
    expect([...after.said]).toEqual([back])
  })

  test("a prompt OpenAgent went on with whose stop is not among the lines read is the stop's row itself", () => {
    const back = prompt(restartedPrompt([]))
    const { stops, said } = restartStops([back])
    expect(stops.get(back)).toEqual({ updated: false, wentOn: true, cutOff: [] })
    expect(said.size).toBe(0)
  })

  test("a person's message after a pause does not take its place: the stop waits on OpenAgent's own prompt", () => {
    const paused: RunEvent = { kind: 'end', ok: false, paused: true, by: { openagent: 'restart' } }
    const { stops, said } = restartStops([paused, prompt('and the docs too')])
    expect(stops.get(paused)?.wentOn).toBe(false)
    expect(said.size).toBe(0)
  })

  test('the line under the rule: updating or restarting, then updated or restarted, and the session goes on by itself', () => {
    expect(restartLine({ updated: true, wentOn: false, cutOff: [] })).toBe('OpenAgent is updating: the session goes on by itself')
    expect(restartLine({ updated: true, wentOn: true, cutOff: [] })).toBe('OpenAgent updated, and the session went on by itself')
    expect(restartLine({ updated: false, wentOn: false, cutOff: [] })).toBe('OpenAgent is restarting: the session goes on by itself')
    expect(restartLine({ updated: false, wentOn: true, cutOff: [] })).toBe('OpenAgent restarted, and the session went on by itself')
  })

  test('what the stop ended, short, for the hover of its line: nothing when it ended nothing', () => {
    expect(restartEnded({ updated: true, wentOn: true, cutOff: [] })).toBeUndefined()
    expect(restartEnded({ updated: true, wentOn: true, cutOff: ['sleep 150 && echo finished'] })).toBe('It ended sleep 150 && echo finished.')
    const long = `pnpm exec vitest run ${'components/'.repeat(10)}EventList.test.tsx`
    expect(restartEnded({ updated: false, wentOn: true, cutOff: ['pnpm test:changed', long, 'Review the diff', 'pnpm dev'] })).toBe(`It ended pnpm test:changed; ${long.slice(0, 59)}…; Review the diff and 1 more.`)
  })

  test("the prompt OpenAgent went on with is the one whose turn continues the stopped one's", () => {
    expect(wentOnFrom(prompt(restartedPrompt([], true)))).toBe(true)
    expect(wentOnFrom(prompt('fix the parser'))).toBe(false)
    expect(wentOnFrom(undefined)).toBe(false)
  })
})
