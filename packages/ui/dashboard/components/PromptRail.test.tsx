import { continuationPrompt, type RunEvent } from '@openagt/hooks'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render as rendered, screen, within } from '@testing-library/react'
import { ModulesContext } from '../lib/use-modules.js'
import { SAMPLE_CALLS, questionCard } from '../test-utils.js'
import { RunCalls } from './ToolCalls.js'

// The jump list at the chat's left (#2503) in a session's chat: a dash per message the person sent,
// and the card that says the message and the start of the agent's answer. Its pointer and scrolling
// need a laid-out page: smoke-prompt-rail.test.ts walks them in Chrome.

vi.mock('../rpc/agents.js', () => ({ onCodingAgents: async () => [], onNamesRuns: async () => true }))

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
    expect(card()).toBe('Fix the loginFixed it in auth.ts.')
    expect(jump.getAttribute('aria-label')).toBe('Jump to message: Fix the login')
    fireEvent.keyDown(jump, { key: 'ArrowDown' })
    expect(card()).toBe('also the logout')
    fireEvent.keyDown(jump, { key: 'End' })
    expect(card()).toBe('open PR nowI opened PR #3826.')
    fireEvent.keyDown(jump, { key: 'ArrowDown' })
    expect(card()).toBe('open PR nowI opened PR #3826.')
    fireEvent.keyDown(jump, { key: 'Home' })
    expect(card()).toBe('Fix the loginFixed it in auth.ts.')
    fireEvent.keyDown(jump, { key: 'Escape' })
    expect(card()).toBeUndefined()
  })

  test("is not there for a chat of one message, nor counts an answer to the agent's question as one", () => {
    render(<EventList events={[start('Fix the login'), text('Which way?'), start(continuationPrompt('Which way?', 'Left')), text('Going left.')]} stick={false} />)
    expect(screen.queryByTestId('prompt-rail')).toBeNull()
  })

  test('is hidden on a touch screen, and shows under the pointer only where the chat leaves no room at its left', () => {
    render(<EventList events={[start('one'), start('two')]} stick={false} />)
    const rail = screen.getByTestId('prompt-rail')
    expect(rail.className).toContain('pointer-coarse:hidden')
    // No layout here: the chat has no room at its left.
    expect(rail.dataset['standing']).toBeUndefined()
    expect(rail.className).toContain('opacity-0')
  })
})
