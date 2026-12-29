import { describe, expect, test } from 'vitest'
import { inBackground, runState, runTone, stateGroupOf } from './run-words.js'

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

describe('a run paused for an OpenAgent restart (#2452)', () => {
  test('says it is paused for the restart, stands with the runs at work, and is neither stopped nor failed', () => {
    expect(runState({ status: 'paused' })).toEqual({ state: 'paused', word: 'paused for restart' })
    expect(stateGroupOf({ status: 'paused' })).toBe('Working')
    expect(stateGroupOf({ status: 'stopped' })).toBe('Done')
  })
})

test('a run waits in a list cut by state whenever its mark says it waits: on its question, or on anything else the person is needed for, at work or done (#3159)', () => {
  expect(stateGroupOf({ status: 'waiting' })).toBe('Waiting')
  expect(stateGroupOf({ status: 'done' }, { words: 'Needs merge', mark: 'pull-request' })).toBe('Waiting')
  expect(stateGroupOf({ status: 'running' }, { words: 'Needs answer' })).toBe('Waiting')
  expect(stateGroupOf({ status: 'done' })).toBe('Done')
})

describe('one status and colour per session, the same everywhere (#3161)', () => {
  const merged = { state: 'merged' }
  const push = { words: 'Needs push', mark: 'branch' } as const

  test('work to commit, push or merge is in the words of what it needs, in a state of its own, never done', () => {
    for (const [mark, words] of [['changes', 'Needs commit'], ['branch', 'Needs push'], ['pull-request', 'Needs merge']] as const) {
      expect(runState({ status: 'done', prs: [merged] }, { words, mark })).toEqual({ state: 'unlanded', word: words })
      expect(stateGroupOf({ status: 'done' }, { words, mark })).toBe('Waiting')
    }
    expect(runState({ status: 'done' }, { words: 'Needs answer', mark: 'question' }).state).toBe('waiting')
  })

  test('while its agent works it is working, whatever a read from before says it left', () => {
    expect(runState({ status: 'running' }, push).state).toBe('running')
    expect(runState({ status: 'running' }, { words: 'Needs answer', mark: 'question' }).state).toBe('waiting')
  })

  test('done is one word: its mark says whether a pull request of it merged, which one closed is not', () => {
    expect(runState({ status: 'done', prs: [{ state: 'closed' }] })).toEqual({ state: 'done', word: 'done' })
    expect(runState({ status: 'done', prs: [{ state: 'closed' }, merged] })).toEqual({ state: 'landed', word: 'done' })
  })

  test('a stopped or a failed session says so, also with its pull request merged', () => {
    expect(runState({ status: 'stopped', prs: [merged] })).toEqual({ state: 'stopped', word: 'stopped' })
    expect(runState({ status: 'failed', prs: [merged] })).toEqual({ state: 'failed', word: 'failed' })
  })

  test('done, stopped and paused read in gray', () => {
    expect(['done', 'landed', 'stopped', 'paused'].map(runTone)).toEqual(Array(4).fill('text-muted-foreground'))
  })
})
