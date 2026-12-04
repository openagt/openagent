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

// T3 Code shows a turn the person stopped whole: its last words are no answer.
test('a turn the person stopped is not folded: the step it was stopped in stays in the chat', () => {
  const turn = [
    driver({ type: 'start', prompt: 'go' }),
    driver({ type: 'text', text: 'Starting the loop.' }),
    driver({ type: 'action', label: 'Bash', detail: 'sleep 90', id: 's1' }),
    driver({ type: 'result', text: 'Starting the loop.' }),
  ]
  const { container, rerender } = render(<EventList events={[...turn, { kind: 'end', ok: true }]} stick={false} />)
  expect(container.textContent).toContain('Worked')
  expect(container.textContent).not.toContain('sleep 90')
  rerender(<EventList events={[...turn, { kind: 'end', ok: false, stopped: true }]} stick={false} />)
  expect(container.textContent).not.toContain('Worked')
  expect(container.textContent).toContain('sleep 90')
})

test('the command a stop cut short reads Stopped, not Failed; one that failed before the agent went on stays failed', () => {
  const cut = [
    driver({ type: 'start', prompt: 'go' }),
    driver({ type: 'action', label: 'Bash', detail: 'false', id: 'f1' }),
    driver({ type: 'output', id: 'f1', text: '', failed: true, exitCode: 1 }),
    driver({ type: 'text', text: 'That failed; now the loop.' }),
    driver({ type: 'action', label: 'Bash', detail: 'sleep 90', id: 's1' }),
    driver({ type: 'output', id: 's1', text: 'rejected', failed: true }),
    driver({ type: 'result', text: 'That failed; now the loop.' }),
    { kind: 'end', ok: false, stopped: true } as RunEvent,
  ]
  render(<EventList events={cut} stick={false} />)
  expect(screen.getByRole('button', { name: /sleep 90, stopped$/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /false, failed$/ })).toBeTruthy()
  expect(screen.getAllByText('Stopped')).toHaveLength(2)
})

test('an opened thought says "Thought" and when on its row, and is whole under it once, not twice', () => {
  const at = '2026-01-01T10:00:00.000Z'
  const { container } = render(<EventList events={[driver({ type: 'start', prompt: 'go' }), { ...driver({ type: 'thought', text: 'Only the folder first.' }), at }, driver({ type: 'action', label: 'Bash', detail: 'ls', id: 'l1' })]} working stick={false} />)
  act(() => updatePreferences({ showThinking: true }))
  const row = screen.getByRole('button', { name: 'Thought' })
  expect(row.textContent).toBe('Only the folder first.')
  fireEvent.click(row)
  expect(row.textContent).toContain('Thought')
  expect(row.querySelector('.tabular-nums')).toBeTruthy()
  expect(container.textContent!.split('Only the folder first.')).toHaveLength(2)
  act(() => updatePreferences({ showThinking: false }))
})
