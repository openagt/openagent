import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { QueuedBar, type QueuedRow } from './QueuedBar.js'

// The messages queued for after the turn, in the bar over the message box, as Claude Code on the web keeps them.

afterEach(cleanup)

const row = (id: string, text: string): QueuedRow => ({ id, text, onSendNow: vi.fn(), onEdit: vi.fn(), onRemove: vi.fn() })

describe('QueuedBar', () => {
  test('nothing queued, no bar', () => {
    const { container } = render(<QueuedBar messages={[]} />)
    expect(container.textContent).toBe('')
  })

  test('the count, then a row per message in order: its one line, and send now, edit and remove', () => {
    const one = row('a', 'Also make the seat map\n\nwork on a phone')
    const two = row('b', 'and the docs')
    render(<QueuedBar messages={[one, two]} />)
    const bar = screen.getByRole('region', { name: 'Queued messages' })
    expect(within(bar).getByText('2 messages queued')).toBeTruthy()
    const rows = within(bar).getAllByRole('listitem')
    expect(rows.map(each => each.querySelector('.truncate')!.textContent)).toEqual(['Also make the seat map work on a phone', 'and the docs'])
    expect(within(rows[0]!).getAllByRole('button').map(press => press.getAttribute('aria-label'))).toEqual(['Send now', 'Edit', 'Remove'])
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'Send now' }))
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Edit' }))
    fireEvent.click(within(rows[1]!).getByRole('button', { name: 'Remove' }))
    expect([one.onSendNow, one.onEdit, one.onRemove, two.onSendNow, two.onEdit, two.onRemove].map(fn => (fn as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 0, 0, 0, 1, 1])
  })

  test('one message is "1 message queued"; a send now on its way holds the presses, and a refusal is said', () => {
    render(<QueuedBar messages={[row('a', 'later')]} busy refused="could not reach the session" />)
    expect(screen.getByText('1 message queued')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Send now' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toBe('could not reach the session')
  })
})
