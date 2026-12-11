import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { DesignPage } from './DesignPage.js'
import { designsHost, listed } from './test-host.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('a design open', () => {
  test('its bar: the way back, its title and where it stands, the session that made it, its boards; Pick… writes the pick', async () => {
    let design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1' }, { from: 'checkout', session: 'run-1' })
    const host = designsHost(
      (name, input) => {
        if (name === 'pick') {
          design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1', status: 'picked', picked: String(input['board']) }, { from: 'checkout', session: 'run-1' })
          return { ok: true, design: design.design }
        }
        return name === 'design' ? design : null
      },
      [{ id: 'run-1', status: 'done', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }],
    )
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" session="run-1" />, host)
    expect(await screen.findByRole('heading', { name: 'Cart page options' })).toBeTruthy()
    expect(screen.getByText('Open')).toBeTruthy()
    expect(await screen.findByRole('link', { name: 'Cart page design' })).toBeTruthy()
    expect(screen.getByText(/2 boards/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Designs' }))
    expect(host.backToPage).toHaveBeenCalledWith('designs')

    await openMenu(screen.getByRole('button', { name: 'Pick…' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /A · Side/ }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'pick', { folder: '2026-12-11_cart', board: 'a.html', session: 'run-1' }))
    expect(await screen.findByText('Picked A')).toBeTruthy()
  })

  test('a design read from an ended session’s branch is not picked, and says why', async () => {
    const host = designsHost(name => (name === 'design' ? listed('2026-12-11_cart', { title: 'Cart' }, { from: 'branch', session: 'run-1' }) : null))
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" session="run-1" />, host)
    const pick = await screen.findByRole('button', { name: 'Pick…' })
    expect(pick.hasAttribute('disabled') || pick.getAttribute('aria-disabled') === 'true' || pick.hasAttribute('data-disabled')).toBe(true)
  })

  test('a folder the place does not hold says so', async () => {
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_gone" />, designsHost(() => null))
    expect(await screen.findByText(/No such design here/)).toBeTruthy()
  })
})
