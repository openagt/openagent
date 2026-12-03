import { describe, expect, test } from 'vitest'
import { runState, stateGroupOf } from './run-words.js'

describe('a run paused for an OpenAgent update (#2452)', () => {
  test('says it is paused for the update, stands with the runs at work, and is neither stopped nor failed', () => {
    expect(runState({ status: 'paused' })).toEqual({ state: 'paused', word: 'paused for update' })
    expect(stateGroupOf('paused')).toBe('Working')
    expect(stateGroupOf('stopped')).toBe('Done')
  })
})
