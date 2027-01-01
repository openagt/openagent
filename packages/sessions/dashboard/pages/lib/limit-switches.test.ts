import { describe, expect, test } from 'vitest'
import { switchedAccountPrompt, switchedNotice } from '../../../src/browser.js'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { limitSwitches } from './limit-switches.js'

const said = "You've hit your weekly limit · resets Dec 6, 4pm (Europe/Budapest)"

/** What a turn its account's limit stopped writes, as the vike session's did, up to the switch's notice. */
function hitLimit(): SessionEvent[] {
  return [
    { kind: 'driver', event: { type: 'action', label: 'Bash', detail: 'git fetch' } },
    { kind: 'driver', event: { type: 'rate-limit', limit: { status: 'rejected', window: 'seven_day', resetsAt: 1796569200000 } } },
    { kind: 'driver', event: { type: 'text', text: said } },
    { kind: 'driver', event: { type: 'error', message: said } },
    { kind: 'driver', event: { type: 'notice', message: switchedNotice({ from: 'Dani', to: 'Dani_4', agent: 'Claude', freesIn: '3 days' }) } },
  ]
}

describe('a usage limit OpenAgent went on from on another account', () => {
  test('is one line on the prompt it went on with; the usage reading, the message, the error and the notice are no rows', () => {
    const events = [...hitLimit(), { kind: 'driver', event: { type: 'start', prompt: switchedAccountPrompt('Claude') } } satisfies SessionEvent]
    const { hidden, words } = limitSwitches(events)
    expect(hidden).toEqual(new Set(events.slice(1, 5)))
    expect(words.get(events[5]!)).toEqual({ said: "Dani's Claude account hit its weekly limit. The session continued on Dani_4's." })
    expect(words.size).toBe(1)
  })

  test('an account Claude refused is said so: its message and error are no rows', () => {
    const refusal = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due"
    const events: SessionEvent[] = [
      { kind: 'driver', event: { type: 'text', text: refusal } },
      { kind: 'driver', event: { type: 'error', message: refusal } },
      { kind: 'driver', event: { type: 'notice', message: switchedNotice({ from: 'Dani_4', to: 'Dani', agent: 'Claude', freesIn: '5 h', refused: true }) } },
      { kind: 'driver', event: { type: 'start', prompt: switchedAccountPrompt('Claude', true) } },
    ]
    const { hidden, words } = limitSwitches(events)
    expect(hidden).toEqual(new Set(events.slice(0, 3)))
    expect(words.get(events[3]!)).toEqual({ said: "Claude refused Dani_4's account. The session continued on Dani's." })
  })

  test('until the prompt is there, the line is on the notice', () => {
    const events = hitLimit()
    const { hidden, words } = limitSwitches(events)
    expect(hidden.has(events[4]!)).toBe(false)
    expect(words.get(events[4]!)?.said).toBe("Dani's Claude account hit its weekly limit. The session continued on Dani_4's.")
  })

  test('the agent\'s work before the limit and an earlier error stay', () => {
    const earlier: SessionEvent = { kind: 'driver', event: { type: 'error', message: 'the tool crashed' } }
    const events = [earlier, ...hitLimit()]
    const { hidden } = limitSwitches(events)
    expect(hidden.has(earlier)).toBe(false)
    expect(hidden.has(events[1]!)).toBe(false)
  })

  test('a limit with no switch after it, the session stopped, folds nothing', () => {
    const events = hitLimit().slice(0, 4)
    expect(limitSwitches([...events, { kind: 'end', ok: false, detail: 'All 3 Claude accounts are at their limit.' }])).toEqual({ hidden: new Set(), words: new Map() })
  })

  test('a switch whose window was not said says the limit alone', () => {
    const notice: SessionEvent = { kind: 'driver', event: { type: 'notice', message: switchedNotice({ from: 'Rom', to: 'Dani', agent: 'Codex' }) } }
    expect(limitSwitches([notice]).words.get(notice)?.said).toBe("Rom's Codex account hit its limit. The session continued on Dani's.")
  })
})
