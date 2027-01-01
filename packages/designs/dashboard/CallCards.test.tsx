import { afterEach, describe, expect, test } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import type { SessionPut } from '../src/puts.js'
import { DesignCallCards } from './CallCards.js'
import { DesignsPane } from './DesignsPane.js'
import { designsHost, listed } from './test-host.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

// A step that ran from second `from` to second `to` of a minute, and a put of a session's at second `at` of it.
const second = (n: number) => `2026-12-13T10:00:${String(n).padStart(2, '0')}.000Z`
const step = (from: number, to: number) => ({ at: second(from), ended: second(to) })
const put = (path: string, at: number): SessionPut => ({ folder: path.split('/')[0]!, file: path.split('/')[1]!, at: second(at) })

describe('a design’s card in the chat', () => {
  test('under the step that ran while its design.json was put: its title, how far it is written, and Open, which shows it beside the chat', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options' }, { written: { 'today.html': 's1' } })
    const host = designsHost(name => (name === 'design' ? design : name === 'puts' ? [put('2026-12-11_cart/design.json', 12)] : null))
    renderWithHost(<DesignCallCards projectId="p" sessionId="session-1" working calls={[step(10, 15)]} />, host)
    expect(await screen.findByText('Cart page options')).toBeTruthy()
    expect(screen.getByText('Design · 1 of 2 boards · writing A')).toBeTruthy()
    expect(screen.getByRole('link').getAttribute('href'), 'a ⌘-click opens the Designs page').toContain('2026-12-11_cart')
    fireEvent.click(screen.getByRole('link'))
    expect(host.openPane).toHaveBeenCalledWith('p', 'session-1', 'designs')
    expect(host.openPage).not.toHaveBeenCalled()
  })

  test('wherever the put stands in the step’s command, however long: what the session put is asked of the server, once for all the rows of a chat', async () => {
    const design = listed('2026-12-13_bike', { title: 'Bike repair landing' })
    const host = designsHost(name => (name === 'design' ? design : name === 'puts' ? [put('2026-12-13_bike/design.json', 31)] : null))
    renderWithHost(
      <>
        <DesignCallCards projectId="p" sessionId="session-9" working={false} calls={[step(1, 5), step(6, 9)]} />
        <DesignCallCards projectId="p" sessionId="session-9" working={false} calls={[step(20, 40)]} />
        <DesignCallCards projectId="p" sessionId="session-9" working={false} calls={[step(50, 55)]} />
      </>,
      host,
    )
    expect(await screen.findByText('Bike repair landing')).toBeTruthy()
    expect(screen.getAllByRole('link'), 'under the step that ran then, and no other').toHaveLength(1)
    expect(host.call.mock.calls.filter(call => call[1] === 'puts')).toHaveLength(1)
  })

  test("Open shows the card's own design in the Designs tab, not the session's newest", async () => {
    const cart = listed('2026-12-11_cart', { title: 'Cart page options' }, { written: { 'today.html': 's1' } })
    const blog = listed('2026-12-12_blog', { title: 'Blog' }, { written: { 'today.html': 's1' } })
    const host = designsHost(name => (name === 'design' ? cart : name === 'session' ? [blog, cart] : name === 'puts' ? [put('2026-12-11_cart/design.json', 12)] : null))
    renderWithHost(<DesignCallCards projectId="p" sessionId="session-3" working={false} calls={[step(10, 15)]} />, host)
    fireEvent.click(await screen.findByRole('link'))
    cleanup()
    renderWithHost(<DesignsPane projectId="p" sessionId="session-3" context={{ files: new Set<string>(), toggle: () => {} }} />, host)
    expect(await screen.findByRole('button', { name: /Cart page options/ })).toBeTruthy()
  })

  test('none under a step that only put boards', async () => {
    const host = designsHost(name => (name === 'puts' ? [put('2026-12-11_cart/a.html', 12)] : null))
    const { container } = renderWithHost(<DesignCallCards projectId="p" sessionId="session-1" working={false} calls={[step(10, 15)]} />, host)
    await waitFor(() => expect(host.call).toHaveBeenCalled())
    await act(async () => {})
    expect(container.textContent).toBe('')
  })

  test("under a folded turn's answer, a card for each design the turn made or changed: one whose boards alone it put too", async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options' }, { written: { 'today.html': 's1' } })
    const host = designsHost(name => (name === 'design' ? design : name === 'puts' ? [put('2026-12-11_cart/a.html', 12), put('2026-12-11_cart/today.html', 22)] : null))
    renderWithHost(<DesignCallCards projectId="p" sessionId="session-1" working={false} answer calls={[step(10, 15), step(20, 25)]} />, host)
    expect(await screen.findByText('Cart page options')).toBeTruthy()
    expect(screen.getAllByRole('link')).toHaveLength(1)
  })

  test('a design the turn going on puts opens the Designs tab beside the chat, once for each design; one put in a turn before opens nothing', async () => {
    let puts = [put('2026-12-12_shop/design.json', 12)]
    const host = designsHost(name => (name === 'puts' ? puts : null))
    const calls = [step(10, 15)]
    const { rerender } = renderWithHost(<DesignCallCards projectId="p" sessionId="session-2" working calls={calls} />, host)
    await screen.findByRole('link')
    expect(host.openPane).not.toHaveBeenCalled()
    rerender(<DesignCallCards projectId="p" sessionId="session-2" working live calls={calls} />)
    expect(host.openPane.mock.calls).toEqual([['p', 'session-2', 'designs']])
    // Its next board, or its card drawn again under the turn's answer, opens nothing more: a tab closed meanwhile stays closed.
    puts = [...puts, put('2026-12-12_shop/a.html', 22)]
    rerender(<DesignCallCards projectId="p" sessionId="session-2" working live calls={[...calls, step(20, 25)]} />)
    await waitFor(() => expect(host.call.mock.calls.filter(call => call[1] === 'puts'), 'asked again at once, a step of the row ended').toHaveLength(2))
    await act(async () => {})
    cleanup()
    renderWithHost(<DesignCallCards projectId="p" sessionId="session-2" working={false} answer calls={calls} />, host)
    await screen.findByRole('link')
    expect(host.openPane).toHaveBeenCalledTimes(1)
    // Another design of the turn opens it again.
    puts = [...puts, put('2026-12-12_blog/b.html', 32)]
    cleanup()
    forgetRemembered()
    renderWithHost(<DesignCallCards projectId="p" sessionId="session-2" working live calls={[step(30, 35)]} />, host)
    await waitFor(() => expect(host.openPane).toHaveBeenCalledTimes(2))
  })
})
