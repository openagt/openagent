import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

// Any read of the daemon from the bar fails the test: the bar asks nothing.
vi.mock('../../../../ui/dashboard/rpc/reads.js', () => new Proxy({}, { get: (_t, name) => (name === 'then' ? undefined : () => { throw new Error(`the bar read ${String(name)}`) }) }))

const { NewSessionBar } = await import('./NewSessionBar.js')

afterEach(cleanup)

describe('NewSessionBar', () => {
  test("the page's name, as a session's bar has its name: no project name, no branch, no clean or dirty, no menu (the project's is in the sidebar)", () => {
    const { container } = render(<NewSessionBar />)
    expect(container.textContent).toBe('New agent session')
    const name = screen.getByRole('heading', { level: 1, name: 'New agent session' })
    expect(name.className.split(' ')).toEqual(expect.arrayContaining(['truncate', 'text-sm', 'font-medium']))
    expect(name.nextElementSibling!.className).toContain('grow')
    expect(screen.queryByRole('button', { name: 'Project actions' })).toBeNull()
  })

  test("laid out as an agent's top bar: a line under it only while the chat scrolls under it, the same row, the panes' icons at the end", () => {
    const { container } = render(<NewSessionBar />)
    expect(container.firstElementChild!.className).toBe('shadow-[inset_0_-1px_0_var(--color-border)]')
    const row = container.firstElementChild!.firstElementChild!
    // No layout in the test DOM, so the row is read off its classes.
    expect(row.className).not.toMatch(/border/)
    // It starts 16 in on every screen: a phone opens the sidebar from the bar of pages at its foot.
    for (const cls of ['flex', 'h-11', 'items-center', 'gap-2', 'overflow-hidden', 'pr-2', 'pl-4']) expect(row.className.split(' ')).toContain(cls)
    // The page's name, a spacer that takes the row's width, then the panes' icons, last.
    expect(row.children).toHaveLength(3)
    expect(row.children[1]!.className).toContain('grow')
  })
})
