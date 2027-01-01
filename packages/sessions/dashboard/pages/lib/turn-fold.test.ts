import { describe, expect, test } from 'vitest'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { stoppedWork, turnFolds, turnParts, turnWork, type FoldRow } from './turn-fold.js'

// Rows by a letter: P a prompt, s a run of steps, r a reply, k a reply the fold keeps, a a reply that says again what was answered elsewhere, x a failure, m a message sent mid-turn; '@2' after it: in the turn's part 2.
const says = (row: string): FoldRow => ({ steer: row[0] === 'm', part: Number(row.split('@')[1] ?? 0), boundary: row[0] === 'P', steps: row[0] === 's', reply: 'rka'.includes(row[0]!), kept: row[0] === 'k', failure: row[0] === 'x', aside: row[0] === 'a' })
const folds = (rows: string[], open?: number) => turnFolds(rows, says, open).map(fold => ({ prompt: fold.prompt, answer: fold.last, hidden: [...fold.hidden] }))

describe('turnFolds', () => {
  test('a finished turn hides its steps and the replies before its last one', () => {
    expect(folds(['P1', 'r1', 's1', 'r2', 's2', 'r3'])).toEqual([{ prompt: 'P1', answer: 'r3', hidden: ['r1', 's1', 'r2', 's2'] }])
  })

  test('a turn answered somewhere else than the chat has its last words behind its line too, with its steps; said earlier in the turn, they are as any reply', () => {
    expect(folds(['P1', 's1', 'r1', 's2', 'a1'])).toEqual([{ prompt: 'P1', answer: 'a1', hidden: ['s1', 'r1', 's2', 'a1'] }])
    expect(turnFolds(['P1', 's1', 'a1'], says, undefined)[0]!.aside).toBe(true)
    // With no step to hide either: its words alone are behind the line.
    expect(folds(['P1', 'a1'])).toEqual([{ prompt: 'P1', answer: 'a1', hidden: ['a1'] }])
    expect(folds(['P1', 's1', 'a1', 's2', 'r2'])).toEqual([{ prompt: 'P1', answer: 'r2', hidden: ['s1', 'a1', 's2'] }])
    expect(turnFolds(['P1', 's1', 'r1'], says, undefined)[0]!.aside).toBe(false)
  })

  test('a reply the person answered is kept, and steps after the last reply are hidden too', () => {
    expect(folds(['P1', 's1', 'k1', 's2', 'r2', 's3'])).toEqual([{ prompt: 'P1', answer: 'r2', hidden: ['s1', 's2', 's3'] }])
  })

  test('the turn still going on, a failed one, one with no reply and one with nothing to hide are shown whole', () => {
    expect(folds(['P1', 's1', 'r1', 'P2', 's2', 'r2'], 0).map(fold => fold.prompt)).toEqual(['P1'])
    expect(folds(['P1', 's1', 'x1', 'r1'])).toEqual([])
    expect(folds(['P1', 's1'])).toEqual([])
    expect(folds(['P1', 'r1'])).toEqual([])
  })

  test('rows before the first prompt shown are a turn of their own', () => {
    expect(folds(['s0', 'r0', 'P1', 'r1'])).toEqual([{ prompt: undefined, answer: 'r0', hidden: ['s0'] }])
  })
})

describe('a turn the agent was woken in again', () => {
  test('each part folds on its own: what it said before it waited stays, and the part still going on is shown whole', () => {
    const rows = ['P1', 's1', 'r1', 's2@1', 'r2@1', 's3@2', 'r3@2']
    expect(turnFolds(rows, says, undefined).map(fold => [fold.part, fold.first, fold.last, [...fold.hidden]])).toEqual([
      [0, 's1', 'r1', ['s1']],
      [1, 's2@1', 'r2@1', ['s2@1']],
      [2, 's3@2', 'r3@2', ['s3@2']],
    ])
    expect(turnFolds(rows, says, 2).map(fold => fold.part)).toEqual([0, 1])
  })

  test('a message sent mid-turn parts it: nothing said before it is left out, and what follows is a part that continued', () => {
    const rows = ['P1', 's1', 'r1', 'm1@1', 's2@1', 'r2@1', 'r3@1']
    expect(turnFolds(rows, says, undefined).map(fold => [fold.part, fold.continued, fold.first, fold.last, [...fold.hidden]])).toEqual([
      [0, false, 's1', 'r1', ['s1', 'r1']],
      [1, true, 's2@1', 'r3@1', ['s2@1', 'r2@1']],
    ])
  })

  test('the parts of a log: one more after each end of the turn, from 0 again at a prompt', () => {
    const driver = (event: Extract<SessionEvent, { kind: 'driver' }>['event']): SessionEvent => ({ kind: 'driver', event })
    const events = [driver({ type: 'start', prompt: 'go' }), driver({ type: 'text', text: 'a' }), driver({ type: 'result', text: '' }), driver({ type: 'text', text: 'b' }), driver({ type: 'start', prompt: 'more' }), driver({ type: 'text', text: 'c' })]
    const { partOf, live } = turnParts(events)
    expect(events.map(e => partOf.get(e))).toEqual([0, 0, 0, 1, 0, 0])
    expect(live).toBe(0)
    expect(turnParts(events.slice(0, 4)).live).toBe(1)
  })
})

describe('turnWork', () => {
  const at = (seconds: number): string => new Date(Date.UTC(2026, 0, 1, 10, 0, seconds)).toISOString()
  const driver = (event: Extract<SessionEvent, { kind: 'driver' }>['event'], seconds: number): SessionEvent => ({ kind: 'driver', event, at: at(seconds) })

  test('each part of a turn is counted on its own, from the prompt or the wake to its end; the idle time between is no one\'s', () => {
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
    expect(work.get(first)).toEqual([40_000, 20_000])
    expect(work.get(second)).toEqual([5_000])
  })
})

test('the part the person stopped is every event since its prompt, and no other turn', () => {
  const d = (event: Extract<SessionEvent, { kind: 'driver' }>['event']): SessionEvent => ({ kind: 'driver', event })
  const done = [d({ type: 'start', prompt: 'one' }), d({ type: 'text', text: 'Did it.' }), d({ type: 'result', text: 'Did it.' }), { kind: 'end', ok: true } as SessionEvent]
  // The turn's own end comes before the session's: a stop is of the part that end closed.
  const cut = [d({ type: 'start', prompt: 'two' }), d({ type: 'text', text: 'Starting.' }), d({ type: 'action', label: 'Bash', detail: 'sleep 9', id: 'a' }), d({ type: 'result', text: 'Starting.' })]
  // What it spent is counted after that end, and is no work of a part it was woken for.
  const cost: SessionEvent = { kind: 'usage', costUsd: 0.01 }
  const stopped = stoppedWork([...done, ...cut, cost, { kind: 'end', ok: false, stopped: true } as SessionEvent])
  expect([...stopped]).toEqual([...cut, cost])
})
