import { describe, expect, test } from 'vitest'
import type { RunEvent } from '@openagt/hooks'
import { turnFolds, turnWork, type FoldRow } from './turn-fold.js'

// Rows by a letter: P a prompt, s a run of steps, r a reply, k a reply the fold keeps, x a failure.
const says = (row: string): FoldRow => ({ boundary: row[0] === 'P', steps: row[0] === 's', reply: row[0] === 'r' || row[0] === 'k', kept: row[0] === 'k', failure: row[0] === 'x' })
const folds = (rows: string[], open = false) => turnFolds(rows, says, open).map(fold => ({ prompt: fold.prompt, answer: fold.answer, hidden: [...fold.hidden] }))

describe('turnFolds', () => {
  test('a finished turn hides its steps and the replies before its last one', () => {
    expect(folds(['P1', 'r1', 's1', 'r2', 's2', 'r3'])).toEqual([{ prompt: 'P1', answer: 'r3', hidden: ['r1', 's1', 'r2', 's2'] }])
  })

  test('a reply the person answered is kept, and steps after the last reply are hidden too', () => {
    expect(folds(['P1', 's1', 'k1', 's2', 'r2', 's3'])).toEqual([{ prompt: 'P1', answer: 'r2', hidden: ['s1', 's2', 's3'] }])
  })

  test('the turn still going on, a failed one, one with no reply and one with nothing to hide are shown whole', () => {
    expect(folds(['P1', 's1', 'r1', 'P2', 's2', 'r2'], true).map(fold => fold.prompt)).toEqual(['P1'])
    expect(folds(['P1', 's1', 'x1', 'r1'])).toEqual([])
    expect(folds(['P1', 's1'])).toEqual([])
    expect(folds(['P1', 'r1'])).toEqual([])
  })

  test('rows before the first prompt shown are a turn of their own', () => {
    expect(folds(['s0', 'r0', 'P1', 'r1'])).toEqual([{ prompt: undefined, answer: 'r0', hidden: ['s0'] }])
  })
})

describe('turnWork', () => {
  const at = (seconds: number): string => new Date(Date.UTC(2026, 0, 1, 10, 0, seconds)).toISOString()
  const driver = (event: Extract<RunEvent, { kind: 'driver' }>['event'], seconds: number): RunEvent => ({ kind: 'driver', event, at: at(seconds) })

  test('counts from the prompt to the turn\'s end, and again from a wake to the next end; the idle time between is not work', () => {
    const first = driver({ type: 'start', prompt: 'go' }, 0)
    const second = driver({ type: 'start', prompt: 'more' }, 1000)
    const events = [
      first,
      driver({ type: 'text', text: 'a' }, 30),
      driver({ type: 'result', text: '' }, 40),
      // Woken ten minutes later, for twenty seconds.
      driver({ type: 'text', text: 'b' }, 640),
      driver({ type: 'result', text: '' }, 660),
      second,
      driver({ type: 'text', text: 'c' }, 1005),
    ]
    const work = turnWork(events)
    expect(work.get(first)).toBe(60_000)
    expect(work.get(second)).toBe(5_000)
  })
})
