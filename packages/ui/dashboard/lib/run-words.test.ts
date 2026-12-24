import { describe, expect, test } from 'vitest'
import { inBackground, runState, stateGroupOf } from './run-words.js'

describe('a run whose agent ended its turn and waits, idle, on commands in the background', () => {
  test('is in the background, for how long it has waited there: not working, nor waiting on the person', () => {
    const now = Date.parse('2026-12-14T18:29:30.000Z')
    expect(runState({ status: 'running', backgroundSince: '2026-12-14T18:10:00.000Z' }, undefined, now)).toEqual({ state: 'background', word: 'in background · 19m' })
    expect(inBackground('2026-12-14T18:29:00.000Z', now)).toBe('in background · 30s')
    // A question it asked is the person's, whatever it runs; at work, or ended, it is as it is.
    expect(runState({ status: 'running', backgroundSince: '2026-12-14T18:10:00.000Z' }, { words: 'Needs answer' }, now)).toEqual({ state: 'waiting', word: 'Needs answer' })
    expect(runState({ status: 'running' }).state).toBe('running')
    expect(runState({ status: 'done', backgroundSince: '2026-12-14T18:10:00.000Z' }).state).toBe('done')
    // It goes on by itself: never in "Waiting on human".
    expect(stateGroupOf({ status: 'running' })).toBe('Working')
  })
})

describe('a run paused for an OpenAgent update (#2452)', () => {
  test('says it is paused for the update, stands with the runs at work, and is neither stopped nor failed', () => {
    expect(runState({ status: 'paused' })).toEqual({ state: 'paused', word: 'paused for update' })
    expect(stateGroupOf({ status: 'paused' })).toBe('Working')
    expect(stateGroupOf({ status: 'stopped' })).toBe('Done')
  })
})

test('a run waits in a list cut by state whenever its mark says it waits: on its question, or on anything else the person is needed for, at work or done (#3159)', () => {
  expect(stateGroupOf({ status: 'waiting' })).toBe('Waiting')
  expect(stateGroupOf({ status: 'done' }, { words: 'Needs merge' })).toBe('Waiting')
  expect(stateGroupOf({ status: 'running' }, { words: 'Needs answer' })).toBe('Waiting')
  expect(stateGroupOf({ status: 'done' })).toBe('Done')
})
