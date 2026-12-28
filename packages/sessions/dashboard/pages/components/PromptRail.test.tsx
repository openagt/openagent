import type { RunEvent } from '../../../src/log/run-event.js'
import { continuationPrompt } from '@openagt/agent-driver/browser'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render as rendered, screen, within } from '@testing-library/react'
import { ModulesContext } from '../../../../ui/dashboard/lib/use-modules.js'
import { SAMPLE_CALLS, questionCard } from '../../../../ui/dashboard/test-utils.js'
import { RunCalls } from './ToolCalls.js'

// The jump list at the chat's left (#2503) in a session's chat: a dash per message the person sent,
// and the card that says the message and the start of the agent's answer. Its pointer and scrolling
// need a laid-out page: smoke-prompt-rail.test.ts walks them in Chrome.

vi.mock('../../parts/server.js', () => ({ sessionsServer: { agents: async () => [], naming: async () => true } }))

const { EventList } = await import('./EventList.js')

const render = (ui: ReactElement) =>
  rendered(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ModulesContext.Provider value={questionCard().modules}>
        <RunCalls.Provider value={SAMPLE_CALLS}>{children}</RunCalls.Provider>
      </ModulesContext.Provider>
    ),
  })

const start = (prompt: string): RunEvent => ({ kind: 'driver', event: { type: 'start', prompt } })
const text = (said: string): RunEvent => ({ kind: 'driver', event: { type: 'text', text: said } })
const steered = (said: string): RunEvent => ({ kind: 'driver', event: { type: 'steered', text: said } })

afterEach(cleanup)

describe("a session's jump list (#2503)", () => {
  test("has a dash for each message sent; with the keyboard on it, ↑ and ↓ go through them, each card saying the message and the agent's last words of its turn, and Esc closes the card", () => {
    render(<EventList events={[start('Fix **the** login'), text('Looking.'), text('Fixed it in `auth.ts`.'), steered('also the logout'), start('open PR now'), text('I opened PR #3826.')]} stick={false} />)
    const rail = screen.getByTestId('prompt-rail')
    expect(rail.querySelectorAll('[data-rail-strip]')).toHaveLength(3)
    const jump = within(rail).getByRole('button', { name: /^Jump to message/ })
    fireEvent.focus(jump)
    const card = () => screen.queryByTestId('prompt-rail-card')?.textContent
    expect(card()).toBe("1 of 3Fix the loginThe agent's answerFixed it in auth.ts.")
    expect(jump.getAttribute('aria-label')).toBe('Jump to message: Fix the login')
    fireEvent.keyDown(jump, { key: 'ArrowDown' })
    expect(card()).toBe('2 of 3also the logout')
    fireEvent.keyDown(jump, { key: 'End' })
    expect(card()).toBe("3 of 3open PR nowThe agent's answerI opened PR #3826.")
    fireEvent.keyDown(jump, { key: 'ArrowDown' })
    expect(card()).toBe("3 of 3open PR nowThe agent's answerI opened PR #3826.")
    fireEvent.keyDown(jump, { key: 'Home' })
    expect(card()).toBe("1 of 3Fix the loginThe agent's answerFixed it in auth.ts.")
    fireEvent.keyDown(jump, { key: 'Escape' })
    expect(card()).toBeUndefined()
  })

  test('its card says who sent the message and when, and the whole message by its lines, also of one before the lines the chat holds', () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00.000Z'), toFake: ['Date'] })
    try {
      const ada = { login: 'ada', name: 'Ada', avatar: 'https://avatars.example.com/ada' }
      const before = { from: 40, turns: 1, earlier: [], sent: [{ at: 0, turn: 1, text: 'Fix the login:\n- the form\n- the cookie', sentAt: '2026-12-18T11:00:00.000Z', by: ada }] }
      render(<EventList events={[{ ...start('open PR now'), at: '2026-12-20T11:30:00.000Z' }]} before={before} stick={false} />)
      const rail = screen.getByTestId('prompt-rail')
      const jump = within(rail).getByRole('button', { name: /^Jump to message/ })
      fireEvent.focus(jump)
      fireEvent.keyDown(jump, { key: 'Home' })
      const card = screen.getByTestId('prompt-rail-card')
      expect(card.textContent).toMatch(/^Ada2d ago, .*1 of 2Fix the login:\n- the form\n- the cookie$/)
      expect(card.querySelector('img')?.getAttribute('src')).toBe(ada.avatar)
      expect(screen.getByTestId('prompt-rail-box').dataset['open']).toBe('true')
      fireEvent.keyDown(jump, { key: 'End' })
      // Its line does not say who: no name.
      expect(screen.getByTestId('prompt-rail-card').textContent).toMatch(/^30m ago, .*2 of 2open PR now$/)
      fireEvent.keyDown(jump, { key: 'Escape' })
      expect(screen.getByTestId('prompt-rail-box').dataset['open']).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  test("is not there for a chat of one message, nor counts an answer to the agent's question as one", () => {
    render(<EventList events={[start('Fix the login'), text('Which way?'), start(continuationPrompt('Which way?', 'Left')), text('Going left.')]} stick={false} />)
    expect(screen.queryByTestId('prompt-rail')).toBeNull()
  })

  test("names every message of a long session from the start, also the ones before the lines the chat holds, and a jump to one of those reads back to it first", () => {
    const readBack = vi.fn()
    // The chat holds the third turn on: the two messages before it are in the window's list alone.
    const before = { from: 40, turns: 2, earlier: [], sent: [{ at: 0, turn: 1, text: 'Fix the login', answer: 'Fixed it.' }, { at: 12, text: 'also the logout' }, { at: 30, turn: 2, text: continuationPrompt('Which way?', 'Left') }] }
    const { rerender } = render(<EventList events={[start('open PR now'), text('I opened PR #3826.')]} before={before} onReadBack={readBack} stick={false} />)
    const rail = screen.getByTestId('prompt-rail')
    expect(rail.querySelectorAll('[data-rail-strip]')).toHaveLength(3)
    const jump = within(rail).getByRole('button', { name: /^Jump to message/ })
    fireEvent.focus(jump)
    fireEvent.keyDown(jump, { key: 'Home' })
    // An answer to the agent's question is no message of the list: the words after it are the message's before.
    expect(screen.getByTestId('prompt-rail-card').textContent).toBe("1 of 3Fix the loginThe agent's answerFixed it.")
    fireEvent.keyDown(jump, { key: 'Enter' })
    expect(readBack).toHaveBeenCalledExactlyOnceWith(0)
    // A batch that came short of it (another was being read at the press): read back to it again.
    rerender(<EventList events={[steered('also the logout'), start(continuationPrompt('Which way?', 'Left')), start('open PR now'), text('I opened PR #3826.')]} before={{ from: 12, turns: 1, earlier: [], sent: before.sent.slice(0, 1) }} onReadBack={readBack} stick={false} />)
    expect(readBack).toHaveBeenCalledTimes(2)
    expect(readBack).toHaveBeenLastCalledWith(0)
    // Read: no more reading back.
    rerender(<EventList events={[start('Fix the login'), text('Fixed it.'), steered('also the logout'), start(continuationPrompt('Which way?', 'Left')), start('open PR now'), text('I opened PR #3826.')]} onReadBack={readBack} stick={false} />)
    expect(readBack).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('prompt-rail').querySelectorAll('[data-rail-strip]')).toHaveLength(3)
  })

  test('is hidden on a touch screen, and shown with a pointer however little room the chat leaves at its left (#2990)', () => {
    render(<EventList events={[start('one'), start('two')]} stick={false} />)
    const rail = screen.getByTestId('prompt-rail')
    expect(rail.className).toContain('pointer-coarse:hidden')
    // No layout here: the chat has no room at its left, and the rail is not hidden for it.
    expect(rail.className).not.toMatch(/opacity-0/)
  })
})
