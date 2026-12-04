import type { RunEvent } from '@openagt/hooks'
import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../rpc/agents.js', () => ({ onCodingAgents: async () => [], onNamesRuns: async () => true }))
vi.mock('../rpc/preferences.js', () => ({ onPreferences: async () => ({}), patchPreferences: async (patch: object) => patch }))
const { EventList } = await import('./EventList.js')
const { updatePreferences } = await import('../lib/preferences.js')

afterEach(cleanup)

const driver = (event: Extract<RunEvent, { kind: 'driver' }>['event']): RunEvent => ({ kind: 'driver', event })
const events = [
  driver({ type: 'start', prompt: 'go' }),
  driver({ type: 'thought', text: 'First the folder, then the loop.\nMore of it.' }),
  driver({ type: 'action', label: 'Bash', detail: 'mktemp -d', id: 'b1' }),
  driver({ type: 'thought', text: 'Now the table.' }),
  driver({ type: 'action', label: 'Bash', detail: 'ls', id: 'b2' }),
  driver({ type: 'text', text: 'Done.' }),
]

// What the agent thought, for a person who asked to see it (Settings), as T3 Code shows it.
test('each thought is a row of its own where it was thought, parting the steps around it; opened, it is whole', () => {
  const { container } = render(<EventList events={events} working stick={false} />)
  // Off: no thought anywhere, and the two commands are one line.
  expect(screen.queryByRole('button', { name: 'Thought' })).toBeNull()
  expect(container.textContent).not.toContain('mktemp -d')
  act(() => updatePreferences({ showThinking: true }))
  expect(screen.getAllByRole('button', { name: 'Thought' }).map(row => row.textContent)).toEqual(['First the folder, then the loop.', 'Now the table.'])
  const text = container.textContent ?? ''
  expect(text.indexOf('First the folder')).toBeLessThan(text.indexOf('mktemp -d'))
  expect(text.indexOf('mktemp -d')).toBeLessThan(text.indexOf('Now the table.'))
  fireEvent.click(screen.getAllByRole('button', { name: 'Thought' })[0]!)
  expect(screen.getByText(/More of it\./)).toBeTruthy()
  act(() => updatePreferences({ showThinking: false }))
})
