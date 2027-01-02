import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { SessionDetails } from './SessionDetails.js'

const onAgentProviders = vi.hoisted(() => vi.fn(async () => [{ id: 'claude-code', label: 'Claude Code', logo: '<svg/>', models: { models: [{ id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5' }] } }, { id: 'codex', label: 'Codex', models: { models: [] } }]))
vi.mock('../../parts/server.js', () => ({ sessionsServer: { agents: onAgentProviders } }))

afterEach(cleanup)

const answered: SessionEvent = { kind: 'driver', event: { type: 'result', text: 'Done.' } }
const priced = (usd: number): SessionEvent => ({ kind: 'usage', costUsd: usd })
const shown = (label: string) => screen.getByText(label).nextSibling?.textContent

describe('SessionDetails', () => {
  test('before the record holds a priced or answered turn, the strip says so', () => {
    render(<SessionDetails events={[]} />)
    expect(screen.getByText(/No spend reported yet/)).toBeTruthy()
    expect(screen.queryByText('Spent')).toBeNull()
    expect(screen.queryByText('Turns')).toBeNull()
  })

  test('the spend is every priced turn added up and the turns are the answers; the record keeps no token counts, so none show', () => {
    render(<SessionDetails events={[answered, priced(0.5), answered, priced(0.25)]} />)
    expect(shown('Spent')).toBe('$0.75')
    expect(shown('Turns')).toBe('2')
    expect(screen.queryByText('Tokens')).toBeNull()
    expect(screen.queryByText('Cache')).toBeNull()
    expect(screen.queryByText(/No spend reported yet/)).toBeNull()
  })

  test('the agent and model come off the session\'s card, each by the name a person knows it by', async () => {
    render(<SessionDetails events={[]} card={{ driver: 'claude-code', model: 'opus' }} />)
    await waitFor(() => expect(shown('Agent provider')).toBe('Claude Code'))
    await waitFor(() => expect(shown('Model')).toBe('Opus 5.5'))
    // The agent's mark before its name; an agent without one (Codex here) is its name alone.
    expect(screen.getByText('Agent provider').nextElementSibling?.querySelector('[aria-hidden]')).not.toBeNull()
    cleanup()
    // What a session's card holds once Claude Code named the model it ran.
    render(<SessionDetails events={[]} card={{ driver: 'claude-code', model: 'claude-opus-5-5' }} />)
    await waitFor(() => expect(shown('Model')).toBe('Opus 5.5'))
    cleanup()
    render(<SessionDetails events={[]} card={{ driver: 'codex' }} />)
    await waitFor(() => expect(shown('Agent provider')).toBe('Codex'))
    expect(screen.getByText('Agent provider').nextElementSibling?.querySelector('[aria-hidden]')).toBeNull()
    expect(screen.queryByText('Model')).toBeNull()
  })

  test('how long ago the session started, off its card, the moment itself under the pointer', () => {
    const at = new Date(Date.now() - 3.5 * 60 * 60_000)
    render(<SessionDetails events={[]} card={{ driver: 'claude-code', startedAt: at.toISOString() }} />)
    expect(shown('Started')).toBe('3h ago')
    expect(screen.getByText('Started').nextElementSibling?.getAttribute('title')).toBe(at.toLocaleString())
  })

  test('before the card is listed, no agent or model is named', () => {
    render(<SessionDetails events={[]} />)
    expect(screen.queryByText('Agent provider')).toBeNull()
    expect(screen.queryByText('Model')).toBeNull()
  })

  test('an answered turn without a price shows the turn alone', () => {
    render(<SessionDetails events={[answered]} />)
    expect(screen.queryByText('Spent')).toBeNull()
    expect(shown('Turns')).toBe('1')
  })
})
