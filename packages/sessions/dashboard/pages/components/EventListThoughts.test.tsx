import type { SessionEvent } from '../../../src/log/session-event.js'
import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../../parts/server.js', () => ({ sessionsServer: { agents: async () => [], naming: async () => true } }))
vi.mock('../../../../ui/dashboard/rpc/preferences.js', () => ({ onPreferences: async () => ({}), patchPreferences: async (patch: object) => patch }))
const { EventList } = await import('./EventList.js')
const { updatePreferences } = await import('../../../../ui/dashboard/lib/preferences.js')

afterEach(cleanup)

const driver = (event: Extract<SessionEvent, { kind: 'driver' }>['event']): SessionEvent => ({ kind: 'driver', event })
const events = [
  driver({ type: 'start', prompt: 'go' }),
  driver({ type: 'thought', text: 'First the folder, then the loop.\nMore of it.' }),
  driver({ type: 'action', label: 'Bash', detail: 'mktemp -d', id: 'b1' }),
  driver({ type: 'thought', text: 'Now the table.' }),
  driver({ type: 'action', label: 'Bash', detail: 'ls', id: 'b2' }),
  driver({ type: 'text', text: 'Done.' }),
]

// What the agent thought, for a person who asked to see it (Settings), as T3 Code shows it.
test('each thought is a step of its run where it was thought, among the calls around it; opened, it is whole', () => {
  const { container } = render(<EventList events={events} working stick={false} />)
  // Off: no thought anywhere, and the two commands are one line (a chat with no agent provider's words for its calls says them as tools).
  expect(screen.getByRole('button', { name: 'Used 2 tools' })).toBeTruthy()
  expect(container.textContent).not.toContain('mktemp -d')
  act(() => void updatePreferences({ showThinking: true }))
  // On: still that one line, the thoughts inside it.
  expect(screen.queryByRole('button', { name: 'Thought' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Used 2 tools' }))
  const steps = screen.getByRole('group', { name: 'Steps' })
  expect(Array.from(steps.querySelectorAll('[aria-expanded]')).map(row => row.getAttribute('aria-label'))).toEqual(['Thought', 'Bash mktemp -d', 'Thought', 'Bash ls'])
  expect(screen.getAllByRole('button', { name: 'Thought' }).map(row => row.firstElementChild!.nextElementSibling!.textContent)).toEqual(['First the folder, then the loop.', 'Now the table.'])
  fireEvent.click(screen.getAllByRole('button', { name: 'Thought' })[0]!)
  expect(screen.getByText(/More of it\./)).toBeTruthy()
  act(() => void updatePreferences({ showThinking: false }))
})

test("a thought's row has its words, not its markdown's marks", () => {
  act(() => void updatePreferences({ showThinking: true }))
  render(<EventList events={[driver({ type: 'start', prompt: 'go' }), driver({ type: 'thought', text: '**Checking tests**\n\nThey are slow.' }), driver({ type: 'text', text: 'Done.' })]} working stick={false} />)
  expect(screen.getByRole('button', { name: 'Thought' }).textContent).toBe('Checking tests')
  act(() => void updatePreferences({ showThinking: false }))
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
    { kind: 'end', ok: false, stopped: true } as SessionEvent,
  ]
  render(<EventList events={cut} stick={false} />)
  expect(screen.getByRole('button', { name: /sleep 90, stopped$/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /false, failed$/ })).toBeTruthy()
  expect(screen.getAllByText('Stopped')).toHaveLength(2)
})

test('thoughts with no call yet are a row of the chat; opened, the row says "Thought", and when under the pointer, and the thought is whole under it once, not twice', () => {
  const at = '2026-01-01T10:00:00.000Z'
  // The command is going on: the chat's last row says it, and the thought before it is all of its run.
  const { container } = render(<EventList events={[driver({ type: 'start', prompt: 'go' }), { ...driver({ type: 'thought', text: 'Only the folder first.' }), at }, driver({ type: 'action', label: 'Bash', detail: 'ls', id: 'l1' })]} working stick={false} />)
  expect(screen.queryByRole('button', { name: 'Thought' })).toBeNull()
  act(() => void updatePreferences({ showThinking: true }))
  const row = screen.getByRole('button', { name: 'Thought' })
  const words = row.querySelector('.truncate')!
  expect(words.textContent).toBe('Only the folder first.')
  const time = row.querySelector('.tabular-nums')!
  expect(time.className).toContain('hidden')
  expect(time.className).toContain('group-hover/thought:inline')
  fireEvent.click(row)
  expect(words.textContent).toBe('Thought')
  expect(container.textContent!.split('Only the folder first.')).toHaveLength(2)
  act(() => void updatePreferences({ showThinking: false }))
})
