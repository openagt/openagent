import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { RunEvent } from '../../../src/log/run-event.js'
import { AgentDetails } from './AgentDetails.js'

const onCodingAgents = vi.hoisted(() => vi.fn(async () => [{ id: 'claude-code', label: 'Claude Code', logo: '<svg/>', models: { models: [{ id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5' }] } }, { id: 'codex', label: 'Codex', models: { models: [] } }]))
vi.mock('../../parts/server.js', () => ({ sessionsServer: { agents: onCodingAgents } }))

afterEach(cleanup)

const answered: RunEvent = { kind: 'driver', event: { type: 'result', text: 'Done.' } }
const priced = (usd: number): RunEvent => ({ kind: 'usage', costUsd: usd })
const shown = (label: string) => screen.getByText(label).nextSibling?.textContent

describe('AgentDetails', () => {
  test('before the record holds a priced or answered turn, the strip says so', () => {
    render(<AgentDetails events={[]} />)
    expect(screen.getByText(/No spend reported yet/)).toBeTruthy()
    expect(screen.queryByText('Spent')).toBeNull()
    expect(screen.queryByText('Turns')).toBeNull()
  })

  test('the spend is every priced turn added up and the turns are the answers; the record keeps no token counts, so none show', () => {
    render(<AgentDetails events={[answered, priced(0.5), answered, priced(0.25)]} />)
    expect(shown('Spent')).toBe('$0.75')
    expect(shown('Turns')).toBe('2')
    expect(screen.queryByText('Tokens')).toBeNull()
    expect(screen.queryByText('Cache')).toBeNull()
    expect(screen.queryByText(/No spend reported yet/)).toBeNull()
  })

  test('the agent and model come off the run\'s card, each by the name a person knows it by', async () => {
    render(<AgentDetails events={[]} card={{ driver: 'claude-code', model: 'opus' }} />)
    await waitFor(() => expect(shown('Coding agent')).toBe('Claude Code'))
    await waitFor(() => expect(shown('Model')).toBe('Opus 5.5'))
    // The agent's mark before its name; an agent without one (Codex here) is its name alone.
    expect(screen.getByText('Coding agent').nextElementSibling?.querySelector('[aria-hidden]')).not.toBeNull()
    cleanup()
    // What a run's card holds once Claude Code named the model it ran.
    render(<AgentDetails events={[]} card={{ driver: 'claude-code', model: 'claude-opus-5-5' }} />)
    await waitFor(() => expect(shown('Model')).toBe('Opus 5.5'))
    cleanup()
    render(<AgentDetails events={[]} card={{ driver: 'codex' }} />)
    await waitFor(() => expect(shown('Coding agent')).toBe('Codex'))
    expect(screen.getByText('Coding agent').nextElementSibling?.querySelector('[aria-hidden]')).toBeNull()
    expect(screen.queryByText('Model')).toBeNull()
  })

  test('when the run started, off its card, to the minute', () => {
    const at = new Date(2026, 10, 13, 12, 9, 57, 484)
    render(<AgentDetails events={[]} card={{ driver: 'claude-code', startedAt: at.toISOString() }} />)
    // In the machine's language, as the person reads it: "Nov 13, 12:09 PM" in American English.
    expect(shown('Started')).toBe(at.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))
  })

  test('before the card is listed, no agent or model is named', () => {
    render(<AgentDetails events={[]} />)
    expect(screen.queryByText('Coding agent')).toBeNull()
    expect(screen.queryByText('Model')).toBeNull()
  })

  test('an answered turn without a price shows the turn alone', () => {
    render(<AgentDetails events={[answered]} />)
    expect(screen.queryByText('Spent')).toBeNull()
    expect(shown('Turns')).toBe('1')
  })
})
