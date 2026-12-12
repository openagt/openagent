import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { DesignPage } from './DesignPage.js'
import { designsHost, listed } from './test-host.js'
import type { Comment } from '../src/thread.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('a design open', () => {
  test('its bar: the way back, its title and where it stands, the session that made it, its boards; Pick… writes the pick', async () => {
    let design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1' })
    const host = designsHost(
      (name, input) => {
        if (name === 'pick') {
          design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1', status: 'picked', picked: String(input['board']) })
          return { ok: true, design: design.design }
        }
        return name === 'design' ? design : null
      },
      [{ id: 'run-1', status: 'done', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }],
    )
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    expect(await screen.findByRole('heading', { name: 'Cart page options' })).toBeTruthy()
    expect(screen.getByText('Open')).toBeTruthy()
    expect(await screen.findByRole('link', { name: 'Cart page design' })).toBeTruthy()
    expect(screen.getByText(/2 boards/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Designs' }))
    expect(host.backToPage).toHaveBeenCalledWith('designs')

    await openMenu(screen.getByRole('button', { name: 'Pick…' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /A · Side/ }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'pick', { folder: '2026-12-11_cart', board: 'a.html' }))
    expect(await screen.findByText('Picked A')).toBeTruthy()
  })

  test('a folder the project does not hold says so', async () => {
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_gone" />, designsHost(() => null))
    expect(await screen.findByText(/No such design in this project/)).toBeTruthy()
  })
})

describe("a design's comments", () => {
  // jsdom lays nothing out: the canvas is told it is 1000 by 600, as a ResizeObserver would.
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly told: ResizeObserverCallback) {}
        observe() {
          this.told([{ contentRect: { width: 1000, height: 600 } } as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        disconnect() {}
      },
    )
  })
  afterEach(() => vi.unstubAllGlobals())
  const ASKED: Comment = {
    id: 'c1',
    kind: 'ask',
    board: 'a.html',
    state: 'dark',
    at: [10, 10],
    element: { label: 'button · Pay', selector: 'button#pay', rect: { x: 0, y: 0, w: 10, h: 10 } },
    marks: [{ kind: 'box', colour: '#e5484d', from: [0, 0], to: [20, 20] }],
    by: { name: 'Ana Lee', email: 'ana@example.com' },
    made: '2026-12-12T10:00:00.000Z',
    text: 'Make the button green',
    sessions: ['run-1'],
    replies: [{ by: { name: 'Agent', session: 'run-1' }, at: '2026-12-12T10:02:00.000Z', text: 'Done: A2 has it green.', agent: true, changed: ['a.html'] }],
  }
  const OWED: Comment = { ...ASKED, id: 'c2', text: 'And the total bolder', replies: [] }
  const NOTE: Comment = { ...ASKED, id: 'c3', kind: 'note', text: 'Ask legal about the words', sessions: [], replies: [] }

  test('Comments shows what is owed; the panel lists each thread as a card, the agent’s answer with the boards it changed, and a reply goes to the agent', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1' })
    const host = designsHost(
      (name, input) => {
        if (name === 'design') return design
        if (name === 'comments') return [ASKED, OWED, NOTE]
        if (name === 'reply') return { ok: true, comment: { ...OWED, replies: [{ by: { name: 'Ana Lee' }, at: '2026-12-12T11:00:00.000Z', text: String(input['text']) }] }, sent: 'run-1' }
        return null
      },
      [{ id: 'run-1', status: 'done', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }],
      { people: async (_projectId: string, emails: string[]) => emails.map(email => ({ email, login: 'ana', avatar: 'https://avatars.example/ana.png' })) },
    )
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    const open = await screen.findByRole('button', { name: /Comments\s*1 owed/ })
    fireEvent.click(open)
    const panel = await screen.findByRole('complementary', { name: 'Comments' })
    expect(within(panel).getByRole('radio', { name: /All\s*3/ })).toBeTruthy()
    expect(panel.textContent).toContain('Make the button green')
    expect(panel.textContent).toContain('Done: A2 has it green.')
    expect(panel.textContent).toContain('Changed A')
    // Each writer by their picture, as the sidebar's Log has it: the git host's, for their email.
    await waitFor(() => expect(panel.querySelector('[data-comment="c1"] [data-card="foot"] img')?.getAttribute('src')).toBe('https://avatars.example/ana.png'))
    // The agent's answer by its session's name.
    expect(panel.querySelector('[data-comment="c1"] ul')!.textContent).toContain('Cart page design')
    // Its card pointed at, its marks are drawn clearly on the canvas, though made in another view.
    expect(document.querySelector('[data-marks="c1"]')).toBeNull()
    fireEvent.pointerEnter(panel.querySelector('[data-comment="c1"]')!)
    await waitFor(() => expect(document.querySelector('[data-marks="c1"]')?.getAttribute('opacity')).toBe('1'))
    fireEvent.pointerLeave(panel.querySelector('[data-comment="c1"]')!)
    fireEvent.click(within(panel).getByRole('radio', { name: /Owed\s*1/ }))
    expect(panel.textContent).not.toContain('Make the button green')
    expect(panel.textContent).toContain('And the total bolder')
    fireEvent.click(within(panel).getByRole('radio', { name: /Notes\s*1/ }))
    expect(panel.textContent).toContain('Ask legal about the words')
    fireEvent.click(within(panel).getByRole('radio', { name: /Owed/ }))
    fireEvent.click(within(panel).getByRole('button', { name: /And the total bolder/ }))
    fireEvent.change(within(panel).getByRole('textbox', { name: 'Reply to the agent' }), { target: { value: 'Bolder still' } })
    fireEvent.click(within(panel).getByRole('button', { name: 'Send the reply' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'reply', { folder: '2026-12-11_cart', id: 'c2', text: 'Bolder still' }))
  })

  test('an ask whose session is gone starts a new session with it, and the comment says it went there', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'gone' })
    const startRun = vi.fn(async () => ({ ok: true as const, agentId: 'run-9' }))
    const host = designsHost(
      name => {
        if (name === 'design') return design
        if (name === 'comment') return { ok: true, comment: { ...OWED, id: 'c9', sessions: undefined }, start: { prompt: 'Ana commented on the design…', title: 'Design: Cart page options' } }
        if (name === 'started') return { ok: true, comment: { ...OWED, id: 'c9', sessions: ['run-9'] } }
        return null
      },
      [],
      { startRun },
    )
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    fireEvent.click(await screen.findByRole('button', { name: 'A · Side' }))
    fireEvent.click(within(await screen.findByRole('toolbar', { name: 'The whole of A · Side: what to do' })).getByRole('button', { name: 'Comment' }))
    const card = await screen.findByRole('dialog', { name: 'Comment' })
    expect(card.textContent).toMatch(/new session/i)
    fireEvent.change(within(card).getByRole('textbox'), { target: { value: 'Bigger' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(startRun).toHaveBeenCalledWith('p', 'Ana commented on the design…', { land: false, title: 'Design: Cart page options' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'started', { folder: '2026-12-11_cart', id: 'c9', session: 'run-9' }))
  })
})
