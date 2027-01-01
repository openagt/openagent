import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { renderWithHost } from '@openagt/ui/module/testing'
import { DesignCanvas } from './DesignCanvas.js'
import { forgetFontSheets } from './lib/fonts.js'
import { designsHost } from './test-host.js'
import type { Design } from '../src/design.js'
import type { Comment } from '../src/thread.js'

// The canvas with the agent at work on it: the view following the boards it changes, its cursor by
// the ask it works on, the boards its answers name as links; and an empty design's first board.

beforeEach(() => {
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
  Element.prototype.getAnimations ??= () => []
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  forgetFontSheets()
  vi.unstubAllGlobals()
})

const DESIGN: Design = {
  title: 'Cart',
  status: 'open',
  boards: [
    { file: 'today.html', title: 'Today', x: 0, y: 0, w: 1280, h: 800 },
    { file: 'a.html', title: 'A · Side', x: 1400, y: 0, w: 1280, h: 800 },
  ],
}
const AT = { projectId: 'p', folder: '2026-12-11_cart' }
const host = () => designsHost((name, input) => (name === 'board' ? { html: `<p>${String(input['file'])}</p>` } : null))
/** Where the canvas's boards stand now: the transform of the layer they are on. */
const layer = () => document.querySelector<HTMLElement>('[style*="translate("]')!.style.transform

describe('following the agent', () => {
  test('while it works, the view goes to each board it writes, framed "Following …"; the person moving the view, or Stop, ends it until it works again', async () => {
    const canvas = (written: Record<string, string>, followed?: string) => <DesignCanvas design={DESIGN} written={written} at={AT} fitKey="cart" followed={followed} />
    const { rerender } = renderWithHost(canvas({ 'today.html': '1', 'a.html': '2' }, 'Cart page design'), host())
    const fitted = layer()
    expect(screen.getByText('Following Cart page design')).toBeTruthy()
    // It writes the board at the right: the view fits it.
    rerender(canvas({ 'today.html': '1', 'a.html': '3' }, 'Cart page design'))
    await waitFor(() => expect(layer()).not.toBe(fitted))
    const onA = layer()
    // The board at the right fills the view: the one at the left is out of it.
    expect(onA).toMatch(/^translate\(-\d/)
    // Stop: it writes the other board, and the view stays.
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(screen.queryByText(/^Following/)).toBeNull()
    rerender(canvas({ 'today.html': '4', 'a.html': '3' }, 'Cart page design'))
    expect(layer()).toBe(onA)
    // Done, and at work again: followed again.
    rerender(canvas({ 'today.html': '4', 'a.html': '3' }))
    rerender(canvas({ 'today.html': '4', 'a.html': '3' }, 'Cart page design'))
    expect(screen.getByText('Following Cart page design')).toBeTruthy()
    rerender(canvas({ 'today.html': '5', 'a.html': '3' }, 'Cart page design'))
    await waitFor(() => expect(layer()).not.toBe(onA))
  })

  test('its last board, read with the news that it ended, is followed too', async () => {
    const canvas = (written: Record<string, string>, followed?: string) => <DesignCanvas design={DESIGN} written={written} at={AT} fitKey="cart" followed={followed} />
    const { rerender } = renderWithHost(canvas({ 'today.html': '1', 'a.html': '2' }, 'Cart page design'), host())
    const fitted = layer()
    rerender(canvas({ 'today.html': '1', 'a.html': '3' }))
    await waitFor(() => expect(layer()).not.toBe(fitted))
    expect(screen.queryByText(/^Following/), 'it ended: no frame').toBeNull()
  })

  test('a board the page names from outside the canvas is gone to', async () => {
    const canvas = (goTo?: { file: string; n: number }) => <DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={AT} fitKey="cart" goTo={goTo} />
    const { rerender } = renderWithHost(canvas(), host())
    const fitted = layer()
    rerender(canvas({ file: 'today.html', n: 1 }))
    await waitFor(() => expect(layer()).not.toBe(fitted))
    expect(layer()).toMatch(/^translate\(\d[\d.]*px, \d[\d.]*px\) scale\(0\.54\)$/)
  })
})

describe("the agent's answers", () => {
  const ASKED: Comment = {
    id: 'c1',
    kind: 'ask',
    board: 'a.html',
    at: [100, 100],
    marks: [],
    by: { name: 'Ana Lee' },
    made: '2026-12-12T10:00:00.000Z',
    text: 'Make it green',
    sessions: ['session-1'],
    replies: [{ by: { name: 'Agent', session: 'session-1' }, at: '2026-12-12T10:02:00.000Z', text: 'Today is green now, and A · Side kept its blue.', agent: true, changed: ['today.html'] }],
  }

  test('in a thread, each board an answer names is a link that goes to it', async () => {
    renderWithHost(<DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={AT} fitKey="cart" comments={[ASKED]} focused="c1" onFocus={vi.fn()} />, host())
    const thread = await screen.findByRole('region', { name: /^Thread: Make it green/ })
    const links = [...thread.querySelectorAll<HTMLElement>('[data-board-link]')]
    expect(links.map(link => [link.textContent, link.dataset['boardLink']])).toEqual([
      ['Today', 'today.html'],
      ['A · Side', 'a.html'],
    ])
    const fitted = layer()
    fireEvent.click(within(thread).getByRole('button', { name: 'Today' }))
    await waitFor(() => expect(layer()).not.toBe(fitted))
  })

  test("while it works on an ask, its cursor stands by the ask's pin, with its name", async () => {
    const waiting: Comment = { ...ASKED, replies: [] }
    const work = { name: 'Cart page design', stop: vi.fn(async () => ({ ok: true as const })) }
    const canvas = (working: boolean) => <DesignCanvas design={DESIGN} written={{ 'today.html': '1', 'a.html': '2' }} at={AT} fitKey="cart" comments={[waiting]} work={working ? work : undefined} />
    const { rerender } = renderWithHost(canvas(true), host())
    const cursor = await waitFor(() => document.querySelector<HTMLElement>('[data-agent-cursor]')!)
    expect(cursor.textContent).toBe('Cart page design')
    const pin = document.querySelector<HTMLElement>('[data-pin="c1"]')!
    expect(cursor.style.transform).toBe(`translate(${Number.parseFloat(pin.style.left) + 30}px, ${Number.parseFloat(pin.style.top) - 6}px)`)
    rerender(canvas(false))
    expect(document.querySelector('[data-agent-cursor]')).toBeNull()
  })
})

describe('an empty design', () => {
  test('"Nothing here yet": its first board is chosen, Desktop, Phone, Square or Letter', async () => {
    const onFirstBoard = vi.fn(async () => ({ ok: true as const }))
    renderWithHost(<DesignCanvas design={{ ...DESIGN, boards: [] }} written={{}} at={AT} fitKey="cart" onSend={vi.fn()} onFirstBoard={onFirstBoard} />, host())
    expect(screen.getByText('Nothing here yet.')).toBeTruthy()
    const group = screen.getByRole('group', { name: 'Size of the first board' })
    expect(within(group).getAllByRole('button').map(button => button.textContent)).toEqual(['Desktop1280 × 800', 'Phone390 × 844', 'Square1080 × 1080', 'Letter816 × 1056'])
    await act(async () => void fireEvent.click(within(group).getByRole('button', { name: /Phone/ })))
    expect(onFirstBoard).toHaveBeenCalledWith('phone')
  })
})
