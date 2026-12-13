import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PeopleHere } from './LivePeople.js'
import type { Present } from './lib/live.js'

afterEach(cleanup)

const present = (id: number, login: string, name?: string): Present => ({ id, person: { login, ...(name !== undefined ? { name } : {}) }, colour: '#3e63dd' })

describe('who else has the design open', () => {
  test("a picture each, one person open twice shown once; their names in the dashboard's own tooltip, never the browser's", async () => {
    render(<PeopleHere others={[present(1, 'ana', 'Ana Lee'), present(2, 'bob'), present(3, 'Ana', 'Ana Lee')]} />)
    const group = screen.getByRole('group', { name: 'Also here: Ana Lee, bob' })
    expect(group.textContent).toBe('AB')
    expect(document.querySelector('[title]'), 'no tooltip of the browser').toBeNull()
    fireEvent.focus(group)
    expect((await screen.findByRole('tooltip')).textContent).toBe('Also here: Ana Lee, bob')
  })

  test('nobody else: nothing', () => {
    const { container } = render(<PeopleHere others={[]} />)
    expect(container.textContent).toBe('')
  })
})
