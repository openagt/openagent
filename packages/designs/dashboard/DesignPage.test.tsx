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

  test('the address keeps the board shown alone, or the one selected: a link opens on it, and Copy link says it', async () => {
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
    const writeText = vi.fn(async (_text: string) => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    window.history.replaceState(null, '', '/p/designs/2026-12-11_cart?board=a.html')
    try {
      const design = listed('2026-12-11_cart', { title: 'Cart page options' })
      const host = designsHost(name => (name === 'design' ? design : null))
      renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
      expect(await screen.findByRole('toolbar', { name: 'A · Side: alone' })).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Copy link' }))
      await waitFor(() => expect(writeText).toHaveBeenCalled())
      expect(new URL(writeText.mock.calls[0]![0]).searchParams.get('board')).toBe('a.html')
      // Back on the canvas, the address says so; a board selected there is kept in it.
      fireEvent.click(screen.getByRole('button', { name: 'Back to all boards' }))
      await waitFor(() => expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, ''))
      fireEvent.click(await screen.findByRole('button', { name: 'Today' }))
      await waitFor(() => expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, 'selected=today.html'))
      fireEvent.click(screen.getByRole('button', { name: /Copy link|Copied/ }))
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
      expect(new URL(writeText.mock.calls[1]![0]).search).toBe('?selected=today.html')
    } finally {
      window.history.replaceState(null, '', '/')
      vi.unstubAllGlobals()
    }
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
    expect(within(panel).getByRole('button', { name: 'Which comments: Open' }).textContent).toMatch(/Open\s*3/)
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
    await waitFor(() => expect(document.querySelector('[data-marks="c1"]')).toBeTruthy())
    fireEvent.pointerLeave(panel.querySelector('[data-comment="c1"]')!)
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
    fireEvent.change(within(card).getByRole('textbox'), { target: { value: 'Bigger' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(startRun).toHaveBeenCalledWith('p', 'Ana commented on the design…', { land: false, title: 'Design: Cart page options' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'started', { folder: '2026-12-11_cart', id: 'c9', session: 'run-9' }))
  })

  test('the comments menu lists the open threads, the resolved, your own or all, and the canvas pins the ones listed, or none', async () => {
    Element.prototype.getAnimations ??= () => []
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1' })
    const RESOLVED = { ...ASKED, id: 'c4', text: 'Settled last week', resolved: { by: { name: 'Ben' }, at: '2026-12-12T12:00:00.000Z' } }
    const host = designsHost(name => (name === 'design' ? design : name === 'comments' ? [{ ...ASKED, mine: true }, OWED, RESOLVED] : null))
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    fireEvent.click(await screen.findByRole('button', { name: /Comments/ }))
    const panel = await screen.findByRole('complementary', { name: 'Comments' })
    const listedNow = () => [...panel.querySelectorAll<HTMLElement>('[data-comment]')].map(card => card.dataset['comment'])
    const pinned = () => [...document.querySelectorAll<HTMLElement>('[data-pin]')].map(pin => pin.dataset['pin']).sort()
    await waitFor(() => expect(listedNow()).toEqual(['c2', 'c1']))
    expect(pinned(), 'the open ones are pinned').toEqual(['c1', 'c2'])
    const pickShown = async (was: string, to: RegExp) => {
      await openMenu(within(panel).getByRole('button', { name: `Which comments: ${was}` }))
      fireEvent.click(await screen.findByRole('menuitemradio', { name: to }))
    }
    await pickShown('Open', /Resolved\s*1/)
    await waitFor(() => expect(listedNow()).toEqual(['c4']))
    expect(pinned()).toEqual(['c4'])
    await pickShown('Resolved', /Mine\s*1/)
    await waitFor(() => expect(listedNow()).toEqual(['c1']))
    await pickShown('Mine', /All\s*3/)
    await waitFor(() => expect(listedNow()).toEqual(['c4', 'c2', 'c1']))
    expect(pinned()).toEqual(['c1', 'c2', 'c4'])
    // The pins hidden: the threads stay listed.
    await openMenu(within(panel).getByRole('button', { name: 'Which comments: All' }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Pins on the canvas' }))
    await waitFor(() => expect(pinned()).toEqual([]))
    expect(listedNow()).toHaveLength(3)
  })

  test("under the agent's answer: Undo takes the answer out and is taken back with Redo; Rethink this asks for a different try, on a thread's last answer only", async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1' })
    const kept = { ...ASKED, kept: 'comments/c1/0' }
    // A thread with two asks answered: only its last answer can be tried again.
    const twice: Comment = {
      ...ASKED,
      id: 'c4',
      text: 'Round the corners',
      kept: 'comments/c4/0',
      replies: [
        { by: { name: 'Agent' }, at: '2026-12-12T11:00:00.000Z', text: 'Rounded.', agent: true },
        { by: { name: 'Ana Lee' }, at: '2026-12-12T11:01:00.000Z', text: 'More', kept: 'comments/c4/1' },
        { by: { name: 'Agent' }, at: '2026-12-12T11:02:00.000Z', text: 'Rounder.', agent: true },
      ],
    }
    // An ask whose boards were not kept before it: its answer has nothing to put back.
    let all: Comment[] = [kept, twice, { ...OWED, kept: 'comments/c2/0' }, { ...ASKED, id: 'c5', text: 'No boards kept' }]
    const host = designsHost((name, input) => {
      if (name === 'design') return design
      if (name === 'comments') return all
      if (name === 'undo') {
        const undone = input['undone'] === true
        all = all.map(each => (each.id === input['id'] ? { ...each, replies: each.replies.map((reply, at) => (at !== input['reply'] ? reply : undone ? { ...reply, undone: { by: { name: 'Sam Roe' }, at: '2026-12-12T12:00:00.000Z' } } : { by: reply.by, at: reply.at, text: reply.text, agent: true as const })) } : each))
        return { ok: true }
      }
      if (name === 'rethink') {
        all = all.map(each => (each.id === input['id'] ? { ...each, replies: [...each.replies, { by: { name: 'Sam Roe' }, at: '2026-12-12T12:01:00.000Z', text: 'Try this a different way.', rethink: true as const }] } : each))
        return { ok: true, comment: all[0], sent: 'run-1' }
      }
      return null
    })
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    fireEvent.click(await screen.findByRole('button', { name: /Comments/ }))
    const panel = await screen.findByRole('complementary', { name: 'Comments' })
    const card = (id: string) => panel.querySelector<HTMLElement>(`[data-comment="${id}"]`)!
    await waitFor(() => expect(card('c4')).toBeTruthy())
    // No answer, nothing to undo or try again.
    expect(within(card('c2')).queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(within(card('c2')).queryByRole('button', { name: 'Rethink this' })).toBeNull()
    expect(within(card('c5')).queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(within(card('c5')).getByRole('button', { name: 'Rethink this' })).toBeTruthy()
    // Each answer has its Undo; only the thread's last one a different try.
    expect(within(card('c4')).getAllByRole('button', { name: 'Undo' })).toHaveLength(2)
    expect(within(card('c4')).getAllByRole('button', { name: 'Rethink this' })).toHaveLength(1)
    expect(card('c4').querySelectorAll('[data-answer-actions]')[0]!.textContent).toBe('Undo')

    fireEvent.click(within(card('c1')).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'undo', { folder: '2026-12-11_cart', id: 'c1', reply: 0, undone: true }))
    expect(await within(card('c1')).findByText('Undone by Sam')).toBeTruthy()
    expect(within(card('c1')).queryByRole('button', { name: 'Undo' })).toBeNull()
    fireEvent.click(within(card('c1')).getByRole('button', { name: 'Redo' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'undo', { folder: '2026-12-11_cart', id: 'c1', reply: 0, undone: false }))
    expect(await within(card('c1')).findByRole('button', { name: 'Undo' })).toBeTruthy()

    fireEvent.click(within(card('c1')).getByRole('button', { name: 'Rethink this' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'rethink', { folder: '2026-12-11_cart', id: 'c1' }))
    // Asked again, the thread waits on the agent: nothing to try again until it answers.
    expect(await within(card('c1')).findByText('Try this a different way.')).toBeTruthy()
    expect(within(card('c1')).queryByRole('button', { name: 'Rethink this' })).toBeNull()
    expect(within(card('c1')).getByText(/Answer owed/)).toBeTruthy()
  })

  test("an answer that comes while the page is open is said at the canvas's foot, with its Undo, or Read when nothing changed; the clock in the bar lists every ask, the newest first; a link to a comment opens its thread", async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1' })
    const old = { ...ASKED, kept: 'comments/c1/0' }
    let all: Comment[] = [old, { ...OWED, kept: 'comments/c2/0' }, { ...NOTE, id: 'c3', kind: 'ask', text: 'Which title?', replies: [] }]
    const host = designsHost((name, input) => {
      if (name === 'design') return design
      if (name === 'comments') return all
      if (name === 'undo') return { ok: true, said: input }
      return null
    })
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" comment="c2" />, host)
    // The link's comment is open, its thread beside its pin.
    expect(await screen.findByRole('region', { name: /^Thread: And the total bolder/ })).toBeTruthy()
    // Answers from before the page was opened wait behind the clock.
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'comments', expect.anything()))
    expect(document.querySelector('[data-landed]')).toBeNull()

    // The agent answers both owed asks now: one with a change, one in words alone.
    all = [old, { ...OWED, kept: 'comments/c2/0', replies: [{ by: { name: 'Agent' }, at: '2026-12-12T12:00:00.000Z', text: 'The total is bold now.\nIn A.', agent: true, changed: ['a.html'] }] }, { ...all[2]!, replies: [{ by: { name: 'Agent' }, at: '2026-12-12T12:01:00.000Z', text: 'Pick one of three.', agent: true }] }]
    const changed = await screen.findByText('The total is bold now.', { selector: '[data-landed] span' }, { timeout: 8_000 })
    const line = changed.closest<HTMLElement>('[data-landed]')!
    expect(line.dataset['landed']).toBe('c2:-1')
    fireEvent.click(within(line).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'undo', { folder: '2026-12-11_cart', id: 'c2', reply: 0, undone: true }))
    const words = document.querySelector<HTMLElement>('[data-landed="c3:-1"]')!
    expect(words.textContent).toContain('No change made: the agent replied')
    fireEvent.click(within(words).getByRole('button', { name: 'Read' }))
    expect(await screen.findByRole('region', { name: /^Thread: Which title/ })).toBeTruthy()
    fireEvent.click(within(words).getByRole('button', { name: 'Close' }))
    expect(document.querySelector('[data-landed="c3:-1"]')).toBeNull()

    // The clock lists every ask, the newest first; an ask's words open its thread.
    fireEvent.click(screen.getByRole('button', { name: "The agent's answers" }))
    const list = screen.getByRole('region', { name: "The agent's answers" })
    expect(within(list).getAllByRole('listitem').map(item => item.getAttribute('data-ask'))).toEqual(['c3:-1', 'c2:-1', 'c1:-1'])
    fireEvent.click(within(list).getByRole('button', { name: /Make the button green/ }))
    expect(await screen.findByRole('region', { name: /^Thread: Make the button green/ })).toBeTruthy()
    fireEvent.click(within(list).getByRole('button', { name: "Close the agent's answers" }))
    expect(screen.queryByRole('region', { name: "The agent's answers" })).toBeNull()
  }, 15_000)

  test('a thread is resolved by its tick; its "…" edits it for who wrote it and deletes it for who may', async () => {
    Element.prototype.getAnimations ??= () => []
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'run-1' })
    let all: Array<Comment & { mine?: true; removable?: true }> = [{ ...OWED, mine: true, removable: true }, { ...NOTE, removable: true }, ASKED]
    const host = designsHost((name, input) => {
      if (name === 'design') return design
      if (name === 'comments') return all
      const at = all.findIndex(each => each.id === input['id'])
      if (name === 'resolve') all = all.map((each, i) => (i === at ? { ...each, resolved: { by: { name: 'Ana Lee' }, at: '2026-12-12T12:00:00.000Z' } } : each))
      if (name === 'edit') all = all.map((each, i) => (i === at ? { ...each, text: String(input['text']), edited: '2026-12-12T12:00:00.000Z' } : each))
      if (name === 'remove') all = all.filter((_each, i) => i !== at)
      return name === 'resolve' || name === 'edit' || name === 'remove' ? { ok: true, comment: OWED } : null
    })
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    fireEvent.click(await screen.findByRole('button', { name: /Comments/ }))
    const panel = await screen.findByRole('complementary', { name: 'Comments' })
    const card = (id: string) => panel.querySelector<HTMLElement>(`[data-comment="${id}"]`)!
    await waitFor(() => expect(card('c2')).toBeTruthy())
    // Someone else's: no "…" at all; a note you may delete but did not write: Delete alone.
    expect(within(card('c1')).queryByRole('button', { name: 'More' })).toBeNull()
    await openMenu(within(card('c3')).getByRole('button', { name: 'More' }))
    expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Delete'])
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Delete' }), { key: 'Escape' })

    await openMenu(within(card('c2')).getByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    const words = within(card('c2')).getByRole('textbox', { name: "The comment's words" }) as HTMLTextAreaElement
    expect(words.value).toBe('And the total bolder')
    fireEvent.change(words, { target: { value: 'And the total much bolder' } })
    fireEvent.click(within(card('c2')).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'edit', { folder: '2026-12-11_cart', id: 'c2', text: 'And the total much bolder' }))
    await waitFor(() => expect(card('c2').textContent).toContain('And the total much bolder'))
    expect(card('c2').textContent).toContain('edited')

    // Resolved, it leaves the open ones, and the canvas.
    expect(document.querySelector('[data-pin="c2"]')).toBeTruthy()
    fireEvent.click(within(card('c2')).getByRole('button', { name: 'Resolve' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'resolve', { folder: '2026-12-11_cart', id: 'c2', resolved: true }))
    await waitFor(() => expect(card('c2')).toBeNull())
    expect(document.querySelector('[data-pin="c2"]')).toBeNull()

    await openMenu(within(card('c3')).getByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'remove', { folder: '2026-12-11_cart', id: 'c3' }))
    await waitFor(() => expect(card('c3')).toBeNull())
  })
})
