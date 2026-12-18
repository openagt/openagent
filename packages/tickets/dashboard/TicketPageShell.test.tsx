import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { SidebarHidden } from '@openagt/ui/module/testing'
import { TicketPageShell } from './TicketPageShell.js'
import { fakeHost, renderWithHost } from './test-host.js'

afterEach(cleanup)

describe("a ticket's page", () => {
  test('while the sidebar is hidden, "Show the sidebar" stands before the way back, and pressing it shows the sidebar', () => {
    renderWithHost(
      <SidebarHidden>
        <TicketPageShell onBack={() => {}}>A ticket</TicketPageShell>
      </SidebarHidden>,
      fakeHost(),
    )
    const show = screen.getByRole('button', { name: 'Show the sidebar' })
    expect(show.compareDocumentPosition(screen.getByRole('link', { name: 'Tickets' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Sidebar' })).toBeNull()
    fireEvent.click(show)
    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Show the sidebar' })).toBeNull()
  })
})
