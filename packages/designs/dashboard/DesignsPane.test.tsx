import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { DesignsPane } from './DesignsPane.js'
import { designsHost, listed } from './test-host.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const context = { files: new Set<string>(), toggle: () => {} }

describe('the Designs tab beside a session', () => {
  test('says so while the session has made no design', async () => {
    renderWithHost(<DesignsPane projectId="p" sessionId="session-1" context={context} />, designsHost(name => (name === 'session' ? [] : null)))
    expect(await screen.findByText(/This session has made no design yet/)).toBeTruthy()
  })

  test('with no design yet and its agent at work, a grey board says one shows here as it is written, its words alive', async () => {
    const host = designsHost(name => (name === 'session' ? [] : null), [{ id: 'session-1', status: 'running', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }])
    renderWithHost(<DesignsPane projectId="p" sessionId="session-1" context={context} />, host)
    const waiting = await screen.findByText('Waiting for a design…')
    expect(waiting.getAttribute('role')).toBe('status')
    expect(waiting.className).toContain('text-shimmer')
    expect(document.querySelector('[data-no-design-yet]')!.textContent).toContain('If this session’s agent makes a design, it appears here board by board.')
    expect(screen.queryByText(/Ask its agent for a mock/)).toBeNull()
  })

  test('on a project’s own page, it leads to the Designs page', () => {
    const host = designsHost(() => null)
    renderWithHost(<DesignsPane projectId="p" context={context} />, host)
    const open = screen.getByRole('link', { name: 'Open Designs' })
    expect(open.getAttribute('href')).toBe('/p/designs')
    fireEvent.click(open)
    expect(host.openPage).toHaveBeenCalledWith('designs', [], 'p')
  })

  test('reads the designs the session made', async () => {
    const host = designsHost(name => (name === 'session' ? [listed('2026-12-11_cart', { title: 'Cart', session: 'session-1' })] : null))
    renderWithHost(<DesignsPane projectId="p" sessionId="session-1" context={context} />, host)
    expect(await screen.findByRole('application', { name: /Cart: its boards on a canvas/ })).toBeTruthy()
    expect(host.call).toHaveBeenCalledWith('p', 'session', { sessionId: 'session-1' })
    // A design of one page has no pages to pick between.
    expect(screen.queryByRole('button', { name: /^Page: / })).toBeNull()
  })

  test('a design of several pages shows its first, the others a pick away: no page is added, renamed or deleted from here', async () => {
    Element.prototype.getAnimations ??= () => []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly told: ResizeObserverCallback) {}
        observe() {
          this.told([{ contentRect: { width: 1000, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        unobserve() {}
        disconnect() {}
      },
    )
    try {
      const boards = [
        { file: 'today.html', title: 'Today', x: 0, y: 0, w: 1280, h: 800 },
        { file: 'a.html', title: 'A · Side', x: 0, y: 0, w: 1280, h: 800, on: 'flow' },
      ]
      const design = listed('2026-12-11_cart', { title: 'Cart', session: 'session-1', pages: [{ id: 'home', title: 'Home' }, { id: 'flow', title: 'Checkout flow' }], boards })
      renderWithHost(<DesignsPane projectId="p" sessionId="session-1" context={context} />, designsHost(name => (name === 'session' ? [design] : null)))
      const shown = () => [...document.querySelectorAll('[data-board-title]')].map(title => title.getAttribute('data-board-title'))
      await waitFor(() => expect(shown()).toEqual(['today.html']))
      await openMenu(screen.getByRole('button', { name: 'Page: Home' }))
      expect((await screen.findAllByRole('menuitemradio')).map(row => row.textContent)).toEqual(['Home', 'Checkout flow'])
      expect(screen.queryByRole('menuitem')).toBeNull()
      fireEvent.click(screen.getByRole('menuitemradio', { name: 'Checkout flow' }))
      await waitFor(() => expect(shown()).toEqual(['a.html']))
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
