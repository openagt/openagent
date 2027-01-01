import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

/** What a reader gets of the row: its words less their copy the band of light shows. */
const shownText = (el: Element): string | null => {
  const copy = el.cloneNode(true) as Element
  copy.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove())
  return copy.textContent
}

vi.mock('../../parts/server.js', () => ({ sessionsServer: { agents: async () => [{ id: 'claude-code', label: 'Claude Code', models: { models: [{ id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5' }] } }, { id: 'codex', label: 'Codex', models: { models: [] } }] } }))

const { SessionLine } = await import('./SessionLine.js')

afterEach(cleanup)

describe('SessionLine', () => {
  test('while the session is set up it is the chat\u2019s moving row naming the step going on, with no seconds and no button, as T3 Code\u2019s "Starting Claude"', async () => {
    const { rerender } = render(<SessionLine setup={{}} />)
    // No card yet.
    expect(shownText(screen.getByRole('status'))).toBe('Starting session')
    expect(screen.queryByRole('button')).toBeNull()
    // The card is there and names the coding agent: its checkout is being made.
    rerender(<SessionLine setup={{ driver: 'claude-code' }} />)
    await waitFor(() => expect(shownText(screen.getByRole('status'))).toBe("Creating the session's folder"))
    // An agent that runs elsewhere has no checkout made here.
    rerender(<SessionLine setup={{ driver: 'claude-code', elsewhere: true }} />)
    expect(shownText(screen.getByRole('status'))).toBe('Starting session')
    // The card names the branch: the checkout is made, the coding agent is being started.
    rerender(<SessionLine setup={{ driver: 'claude-code', branch: 'agent-1' }} />)
    await waitFor(() => expect(shownText(screen.getByRole('status'))).toBe('Starting Claude Code'))
    // Or its checkout, of an agent with no branch of its own.
    rerender(<SessionLine setup={{ driver: 'claude-code', workspace: '/repo/.branches/agent-1' }} />)
    expect(shownText(screen.getByRole('status'))).toBe('Starting Claude Code')
  })

  test('a coding agent the page does not know is named as its card names it; one the card does not name is "the coding agent"', () => {
    const { rerender } = render(<SessionLine setup={{ driver: 'other-agent', branch: 'agent-1' }} />)
    expect(shownText(screen.getByRole('status'))).toBe('Starting other-agent')
    rerender(<SessionLine setup={{ branch: 'agent-1' }} />)
    expect(shownText(screen.getByRole('status'))).toBe('Starting the coding agent')
  })
})
