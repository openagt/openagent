import type { SessionEvent } from '../../../src/log/session-event.js'
import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { AgentErrorCount } from './AgentErrorCount.js'

afterEach(cleanup)

// The count is the session header's half of the error capability (#1500): the log carries the
// errors themselves, this says how many there were without the reader scrolling for them.
describe('AgentErrorCount', () => {
  test('a session that reported no errors shows nothing', () => {
    const { container } = render(<AgentErrorCount events={[{ kind: 'settled' }]} />)
    expect(container.textContent).toBe('')
  })

  test('one error reads singular, the count alone: its headline is the hover', () => {
    render(<AgentErrorCount events={[{ kind: 'error', headline: 'gh is not signed in' }]} />)
    expect(screen.getByText('1 error')).toBeTruthy()
    expect(screen.queryByText(/gh is not signed in/)).toBeNull()
  })

  test("the error a failed session's state already names is not counted again", () => {
    const usage = "You've hit your usage limit."
    const failed: SessionEvent[] = [
      { kind: 'driver', event: { type: 'error', message: usage } },
      { kind: 'end', ok: false, detail: `codex exited (1): ${usage}` },
    ]
    const { container } = render(<AgentErrorCount events={failed} />)
    expect(container.textContent).toBe('')
    cleanup()
    // An error the session went on from is another fact, and still counts beside the failure.
    render(<AgentErrorCount events={[{ kind: 'error', headline: 'gh is not signed in' }, ...failed]} />)
    expect(screen.getByText('1 error')).toBeTruthy()
  })

  test("an error of a turn the session went on from is history: a session resumed after its limit that then ended well says none", () => {
    // As the diary of a session stopped by the five-hour limit, resumed once it reset, reads.
    const limit = "You've hit your 5-hour limit · resets 7am (Europe/Budapest)"
    const failedTurn: SessionEvent[] = [
      { kind: 'driver', event: { type: 'start', prompt: 'Fix the bugs' } },
      { kind: 'driver', event: { type: 'error', message: limit } },
      { kind: 'end', ok: false, detail: 'claude-code exited (1)' },
    ]
    const resumed: SessionEvent[] = [...failedTurn, { kind: 'driver', event: { type: 'start', prompt: 'The limit has reset: continue.' } }, { kind: 'driver', event: { type: 'text', text: 'Done.' } }]
    const { container } = render(<AgentErrorCount events={[...resumed, { kind: 'end', ok: true }]} />)
    expect(container.textContent).toBe('')
    cleanup()
    // Nor while the turn after it is still going.
    expect(render(<AgentErrorCount events={resumed} />).container.textContent).toBe('')
    cleanup()
    // The failed turn, the latest, says it.
    render(<AgentErrorCount events={failedTurn} />)
    expect(screen.getByText('1 error')).toBeTruthy()
    cleanup()
    // And an error of the latest turn counts, however well the turns before it ended.
    render(<AgentErrorCount events={[...resumed, { kind: 'end', ok: true }, { kind: 'driver', event: { type: 'start', prompt: 'And this?' } }, { kind: 'error', headline: 'gh is not signed in' }, { kind: 'end', ok: true }]} />)
    expect(screen.getByText('1 error')).toBeTruthy()
  })

  test('several errors read plural', () => {
    const events: SessionEvent[] = [
      { kind: 'error', headline: 'first thing broke' },
      { kind: 'error', headline: 'second thing broke' },
    ]
    render(<AgentErrorCount events={events} />)
    expect(screen.getByText('2 errors')).toBeTruthy()
  })
})
