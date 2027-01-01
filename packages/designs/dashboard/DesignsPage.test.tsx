import { afterEach, describe, expect, test } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { Unreachable } from '../../ui/dashboard/lib/rpc.js'
import { DesignsPage } from './DesignsPage.js'
import { designsHost, listed } from './test-host.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const DESIGNS = [
  listed('2026-12-11_cart', { title: 'Cart page options', asked: 'suleimansh', session: 'session-1', made: new Date(Date.now() - 2 * 3_600_000).toISOString() }),
  listed('2026-12-10_checkout', { title: 'Checkout page options', status: 'picked', picked: 'a.html', asked: 'Sam Person' }),
  listed('2026-12-09_orders', { title: 'Order history', status: 'built', pr: 'https://github.com/o/r/pull/2727' }),
]

function show() {
  const host = designsHost(name => (name === 'list' ? DESIGNS : null), [{ id: 'session-1', status: 'running', startedAt: new Date().toISOString(), title: 'Cart page design' }])
  renderWithHost(<DesignsPage projects={[{ id: 'p', name: 'shop' }]} />, host)
  return host
}

describe('the Designs page', () => {
  test('a card per design: its title, where it stands, who asked and when, and the session that made it', async () => {
    const host = show()
    const card = (await screen.findByText('Cart page options')).closest('a')!
    expect(within(card).getByText('Open')).toBeTruthy()
    expect(within(card).getByText('Asked by @suleimansh · 2h ago')).toBeTruthy()
    expect(within(card).getByText('Cart page design')).toBeTruthy()
    expect(screen.getByText('Picked A')).toBeTruthy()
    expect(screen.getByText('Built · #2727')).toBeTruthy()
    expect(screen.getByText(/Asked by Sam Person/)).toBeTruthy()
    expect(host.call).toHaveBeenCalledWith('p', 'list', {})
    fireEvent.click(card)
    expect(host.openPage).toHaveBeenCalledWith('designs', ['2026-12-11_cart'], 'p')
  })

  test('designs that cannot be read are not said to be none; with OpenAgent out of reach, the ones read stay', async () => {
    const host = show()
    await screen.findByText('Cart page options')
    host.call.mockClear().mockRejectedValue(new Unreachable())
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'list', {}))
    await act(async () => {})
    expect(screen.getByText('Cart page options')).toBeTruthy()
    cleanup()
    forgetRemembered()
    host.call.mockResolvedValue({ ok: false, error: 'git timed out' })
    renderWithHost(<DesignsPage projects={[{ id: 'p', name: 'shop' }]} />, host)
    expect((await screen.findByRole('alert')).textContent).toBe('Could not read the designs of shop: git timed out')
    expect(screen.queryByText(/No design yet/)).toBeNull()
  })

  test("a design whose session is gone says so on its card, never the session's id", async () => {
    renderWithHost(<DesignsPage projects={[{ id: 'p', name: 'shop' }]} />, designsHost(name => (name === 'list' ? DESIGNS : null)))
    const card = (await screen.findByText('Cart page options')).closest('a')!
    expect(within(card).getByText('From a session that is gone')).toBeTruthy()
    expect(card.textContent).not.toContain('session-1')
  })

  test('the filters say how many stand at each status and keep those; the search finds by title', async () => {
    show()
    await screen.findByText('Cart page options')
    fireEvent.click(screen.getByRole('button', { name: /^Picked/ }))
    expect(screen.queryByText('Cart page options')).toBeNull()
    expect(screen.getByText('Checkout page options')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^All/ }))
    fireEvent.change(screen.getByLabelText('Search designs'), { target: { value: 'order' } })
    await waitFor(() => expect(screen.queryByText('Checkout page options')).toBeNull())
    expect(screen.getByText('Order history')).toBeTruthy()
  })

  test('with no design, its one line says how one is made, with nothing to filter or search', async () => {
    renderWithHost(<DesignsPage projects={[{ id: 'p', name: 'shop' }]} />, designsHost(name => (name === 'list' ? [] : null)))
    expect(await screen.findByText(/^No design yet\./)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Picked/ })).toBeNull()
    expect(screen.queryByLabelText('Search designs')).toBeNull()
  })

  test('New design starts an empty design and opens it, where its first board is chosen', async () => {
    const host = designsHost(name => (name === 'list' ? DESIGNS : name === 'create' ? { ok: true, folder: '2026-12-13_untitled-design' } : null))
    renderWithHost(<DesignsPage projects={[{ id: 'p', name: 'shop' }]} />, host)
    fireEvent.click(await screen.findByRole('button', { name: 'New design' }))
    await waitFor(() => expect(host.openPage).toHaveBeenCalledWith('designs', ['2026-12-13_untitled-design'], 'p'))
    expect(host.call).toHaveBeenCalledWith('p', 'create', {})
  })
})
