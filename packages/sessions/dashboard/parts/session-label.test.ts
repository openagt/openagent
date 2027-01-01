import { describe, expect, test } from 'vitest'
import { sessionLabel, awaitingName, NAMING_WAIT_MS } from './session-label.js'

const NOW = Date.parse('2026-10-14T18:00:00.000Z')
const session = (over: Partial<Parameters<typeof awaitingName>[0]> = {}) => ({ status: 'running' as const, naming: true as const, startedAt: new Date(NOW - 2_000).toISOString(), ...over })

describe('sessionLabel', () => {
  test('the name a session was given comes before the words the person typed', () => {
    expect(sessionLabel({ id: 'r1', title: 'README.md condensing', intent: 'make readme.md shorter', startedAt: '' })).toBe('README.md condensing')
    expect(sessionLabel({ id: 'r1', intent: 'make readme.md shorter', startedAt: '' })).toBe('make readme.md shorter')
    expect(sessionLabel({ id: 'r1', branch: 'agent-x', startedAt: '' })).toBe('agent-x')
  })
})

describe('awaitingName', () => {
  test('a session just started with naming on waits, rather than show the prompt and swap it a second later', () => {
    expect(awaitingName(session(), true, NOW)).toBe(true)
  })

  test('a session whose card does not say its name is being asked waits for nothing: a slash command, or an ask that ended without a name', () => {
    const { naming: _asked, ...unasked } = session()
    expect(awaitingName(unasked, true, NOW)).toBe(false)
  })

  test('nothing waits once there is a name', () => {
    expect(awaitingName(session({ title: 'README.md condensing' }), true, NOW)).toBe(false)
  })

  test('a session that ended or waits on the person waits for nothing: it goes by its prompt in every list at once', () => {
    expect(awaitingName(session({ status: 'waiting' }), true, NOW)).toBe(false)
    expect(awaitingName(session({ status: 'stopped' }), true, NOW)).toBe(false)
  })

  test('naming turned off waits for nothing: no name is coming, so the prompt is the name', () => {
    expect(awaitingName(session(), false, NOW)).toBe(false)
  })

  test('a session too old to still be waiting shows what it has: a session from before naming existed never waits', () => {
    const old = session({ startedAt: new Date(NOW - NAMING_WAIT_MS - 1).toISOString() })
    expect(awaitingName(old, true, NOW)).toBe(false)
    expect(awaitingName(session({ startedAt: 'not a date' }), true, NOW)).toBe(false)
  })
})
