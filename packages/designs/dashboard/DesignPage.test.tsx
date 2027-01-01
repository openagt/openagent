import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { DesignPage } from './DesignPage.js'
import { withMod } from './lib/keys.js'
import { WAKING_MS } from './lib/reach.js'
import { designsHost, listed } from './test-host.js'
import type { Design } from '../src/design.js'
import type { Comment } from '../src/thread.js'

afterEach(() => {
  cleanup()
  forgetRemembered()
})

describe('a design open', () => {
  test('its bar: the way back, its title and where it stands, the session that made it, its boards; Pick… writes the pick', async () => {
    let design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    const host = designsHost(
      (name, input) => {
        if (name === 'pick') {
          design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1', status: 'picked', picked: String(input['board']) })
          return { ok: true, design: design.design }
        }
        return name === 'design' ? design : null
      },
      [{ id: 'session-1', status: 'done', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }],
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

  test('until it is read the page says it is being read, and that it could not be, never a blank page', async () => {
    const host = designsHost(() => null)
    host.call.mockReturnValueOnce(new Promise(() => {}))
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy()
    cleanup()
    forgetRemembered()
    host.call.mockResolvedValue({ ok: false, error: 'git timed out' })
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    expect((await screen.findByRole('alert')).textContent).toBe('Could not read this design. Trying again…')
  })

  test("its bar never says the session's id: nothing of the session until its name is read, and one that is gone said so, with no link", async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: '2026-12-12T20-05-09-358Z' })
    // The session's name comes after the design does.
    let named = (_agents: Array<{ id: string; status: 'done'; startedAt: string; title: string }>): void => {}
    const read = new Promise<Array<{ id: string; status: 'done'; startedAt: string; title: string }>>(resolve => (named = resolve))
    const sessions = vi.fn(() => read)
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(name => (name === 'design' ? design : null), sessions))
    const bar = (await screen.findByRole('heading', { name: 'Cart page options' })).closest('header')!
    expect(await within(bar).findByText(/2 boards/)).toBeTruthy()
    expect(bar.textContent).not.toContain('2026-12-12T20-05-09-358Z')
    expect(bar.textContent).not.toContain('session')
    named([{ id: '2026-12-12T20-05-09-358Z', status: 'done', startedAt: '2026-12-12T20:05:09.358Z', title: 'Bike repair landing' }])
    expect(await within(bar).findByRole('link', { name: 'Bike repair landing' })).toBeTruthy()
    expect(bar.textContent).toContain('from the session Bike repair landing · ')
    cleanup()
    forgetRemembered()

    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(name => (name === 'design' ? design : null)))
    const gone = (await screen.findByRole('heading', { name: 'Cart page options' })).closest('header')!
    expect(await within(gone).findByText(/from a session that is gone · /)).toBeTruthy()
    expect(gone.textContent).not.toContain('2026-12-12T20-05-09-358Z')
    expect(within(gone).queryByRole('link')).toBeNull()
  })

  test('a board its session is writing: the bar says so, and stops saying it within a few seconds of the session ending', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' }, { written: { 'today.html': 's1' } })
    let status: 'running' | 'done' = 'running'
    const sessions = vi.fn(async () => [{ id: 'session-1', status, startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }])
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(name => (name === 'design' ? design : null), sessions))
    const bar = (await screen.findByRole('heading', { name: 'Cart page options' })).closest('header')!
    expect(await within(bar).findByText(/1 of 2 boards · writing/)).toBeTruthy()
    status = 'done'
    await waitFor(() => expect(bar.textContent).not.toContain('writing'), { timeout: 4_000 })
  })

  test('Share: Copy link first, then the design as a PNG, a PDF or its HTML files; one picked is made by the server, with the views the boards are shown in, and downloaded', async () => {
    Element.prototype.getAnimations ??= () => []
    const saved: Array<{ name: string; type: string }> = []
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => (saved.push({ name: '', type: blob.type }), 'blob:made'), revokeObjectURL: () => {} }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.at(-1)!.name = this.download
    })
    window.history.replaceState(null, '', '/p/designs/2026-12-11_cart?view=a.html:dark')
    try {
      let refuse = false
      const design = listed('2026-12-11_cart', { title: 'Cart page options' })
      const host = designsHost((name, input) => {
        if (name === 'exported') return refuse ? { ok: false, error: 'Could not make the file: no Chrome on this computer' } : { ok: true, name: `2026-12-11_cart.${input['as'] === 'html' ? 'zip' : String(input['as'])}`, type: 'application/pdf', data: btoa('%PDF') }
        return name === 'design' ? design : null
      })
      renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
      await screen.findByRole('heading', { name: 'Cart page options' })
      await openMenu(screen.getByRole('button', { name: 'Share' }))
      expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Copy link', 'Download as PNGThis page\'s boards in one picture', 'Download as PDFEvery board, one per PDF page', 'Download as HTMLEvery board, zipped'])
      fireEvent.click(screen.getByRole('menuitem', { name: /Download as PDF/ }))
      await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'exported', { folder: '2026-12-11_cart', as: 'pdf', states: { 'a.html': 'dark' } }))
      await waitFor(() => expect(saved).toEqual([{ name: '2026-12-11_cart.pdf', type: 'application/pdf' }]))
      // One the server could not make says why, beside the menu.
      refuse = true
      await openMenu(await screen.findByRole('button', { name: 'Share' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: /Download as PNG/ }))
      expect((await screen.findByRole('alert')).textContent).toBe('Could not make the file: no Chrome on this computer')
      expect(saved).toHaveLength(1)
    } finally {
      click.mockRestore()
      window.history.replaceState(null, '', '/')
      vi.unstubAllGlobals()
    }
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
      expect(await screen.findByRole('toolbar', { name: 'A · Side, shown alone' })).toBeTruthy()
      await openMenu(screen.getByRole('button', { name: 'Share' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy link' }))
      await waitFor(() => expect(writeText).toHaveBeenCalled())
      expect(new URL(writeText.mock.calls[0]![0]).searchParams.get('board')).toBe('a.html')
      // Back on the canvas, the address says so; a board selected there is kept in it.
      fireEvent.click(screen.getByRole('button', { name: 'Back to all boards' }))
      await waitFor(() => expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, ''))
      fireEvent.click(await screen.findByRole('button', { name: 'Today' }))
      await waitFor(() => expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, 'selected=today.html'))
      await openMenu(screen.getByRole('button', { name: /Share|Link copied/ }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy link' }))
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
      expect(new URL(writeText.mock.calls[1]![0]).search).toBe('?selected=today.html')
    } finally {
      window.history.replaceState(null, '', '/')
      vi.unstubAllGlobals()
    }
  })

  test('a folder the project does not hold says so', async () => {
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_gone" />, designsHost(() => null))
    expect(await screen.findByText(/Could not find this design in this project/)).toBeTruthy()
  })
})

describe("a design's pages", () => {
  const FOLDER = '2026-12-11_cart'
  const HOME = { id: 'home', title: 'Home' }
  const FLOW = { id: 'flow', title: 'Checkout flow' }
  const TODAY = { file: 'today.html', title: 'Today', x: 0, y: 0, w: 1280, h: 800 }
  const SIDE = { file: 'a.html', title: 'A · Side', x: 0, y: 0, w: 1280, h: 800, on: 'flow' }
  /** A project's server holding one design, which the Pages menu changes as the real one does. */
  const serving = (first: Partial<Design>) => {
    let made: Design = { title: 'Cart page options', status: 'open', boards: [TODAY, SIDE], ...first }
    let gone: Design | undefined
    const changed = (next: Design, more: object = {}) => ((made = next), { ok: true, design: made, ...more })
    return designsHost((name, input) => {
      const pages = made.pages ?? [{ id: 'page-1', title: 'Page 1' }]
      const page = String(input['page'])
      if (name === 'design') return listed(FOLDER, made)
      if (name === 'addPage') return changed({ ...made, pages: [...pages, { id: `page-${pages.length + 1}`, title: `Page ${pages.length + 1}` }] }, { page: `page-${pages.length + 1}` })
      if (name === 'renamePage') return changed({ ...made, pages: pages.map(each => (each.id === page ? { ...each, title: String(input['title']) } : each)) })
      if (name === 'movePage') return changed({ ...made, pages: [...pages].reverse() })
      if (name === 'deletePage') return (gone = made), changed({ ...made, pages: pages.filter(each => each.id !== page), boards: made.boards.filter(board => board.on !== page) })
      if (name === 'restorePage') return changed(gone!)
      return null
    })
  }
  const boardsShown = () => [...document.querySelectorAll('[data-board-title]')].map(title => title.getAttribute('data-board-title'))
  beforeEach(() => {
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
  })
  afterEach(() => {
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  test('the bar names the page open, and its menu the pages, the open one ticked: another picked shows its boards alone, and the address says it; a link opens on its page, or on the page of the board it shows', async () => {
    const host = serving({ pages: [HOME, FLOW] })
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} />, host)
    await waitFor(() => expect(boardsShown()).toEqual(['today.html']))
    await openMenu(screen.getByRole('button', { name: 'Page: Home' }))
    expect((await screen.findAllByRole('menuitemradio')).map(row => [row.textContent, row.getAttribute('aria-checked')])).toEqual([
      ['Home', 'true'],
      ['Checkout flow', 'false'],
    ])
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Checkout flow' }))
    await waitFor(() => expect(boardsShown()).toEqual(['a.html']))
    expect(screen.getByRole('button', { name: 'Page: Checkout flow' })).toBeTruthy()
    expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, 'page=flow')
    cleanup()
    forgetRemembered()

    window.history.replaceState(null, '', `/p/designs/${FOLDER}?page=flow`)
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} />, serving({ pages: [HOME, FLOW] }))
    await waitFor(() => expect(boardsShown()).toEqual(['a.html']))
    cleanup()
    forgetRemembered()
    // A page that is none of the design's: its first.
    window.history.replaceState(null, '', `/p/designs/${FOLDER}?page=gone`)
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} />, serving({ pages: [HOME, FLOW] }))
    await waitFor(() => expect(boardsShown()).toEqual(['today.html']))
    cleanup()
    forgetRemembered()
    window.history.replaceState(null, '', `/p/designs/${FOLDER}?selected=a.html`)
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} />, serving({ pages: [HOME, FLOW] }))
    await waitFor(() => expect(boardsShown()).toEqual(['a.html']))
  })

  test('a board an answer names, on another page, is a link that opens its page', async () => {
    const asked = { id: 'c1', kind: 'ask', board: 'today.html', at: [10, 10], marks: [], by: { name: 'Ana Lee' }, made: '2026-12-12T10:00:00.000Z', text: 'Move it', sessions: ['session-1'], replies: [{ by: { name: 'Agent', session: 'session-1' }, at: '2026-12-12T10:02:00.000Z', text: 'I moved it to A · Side.', agent: true }] }
    const made: Design = { title: 'Cart page options', status: 'open', pages: [HOME, FLOW], boards: [TODAY, SIDE] }
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} comment="c1" />, designsHost(name => (name === 'design' ? listed(FOLDER, made) : name === 'comments' ? [asked] : null)))
    const thread = await screen.findByRole('region', { name: /^Thread: Move it/ })
    expect(boardsShown()).toEqual(['today.html'])
    fireEvent.click(within(thread).getByRole('button', { name: 'A · Side' }))
    await waitFor(() => expect(boardsShown()).toEqual(['a.html']))
  })

  test('a design of one page says "Page 1", so New page is at hand: the new page opens, with no board, its title to type over; its "…" copies a link to it', async () => {
    const writeText = vi.fn(async (_text: string) => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const host = serving({ boards: [TODAY] })
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} />, host)
    await waitFor(() => expect(boardsShown()).toEqual(['today.html']))
    await openMenu(screen.getByRole('button', { name: 'Page: Page 1' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New page' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'addPage', { folder: FOLDER }))
    const title = await screen.findByRole<HTMLInputElement>('textbox', { name: 'A new title for Page 2' })
    expect(title.value).toBe('Page 2')
    await waitFor(() => expect(document.activeElement).toBe(title))
    expect([title.selectionStart, title.selectionEnd]).toEqual([0, 6])
    // The new page is open, empty, and the address says it.
    expect(boardsShown()).toEqual([])
    expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, 'page=page-2')
    fireEvent.change(title, { target: { value: '  Empty   states ' } })
    expect(fireEvent.keyDown(title, { key: 'Enter', isComposing: true }), 'the Enter that composes a character is the keyboard’s').toBe(true)
    // Enter is the field's alone: it does not go on to press the button the keyboard goes back to.
    expect(fireEvent.keyDown(title, { key: 'Enter' }), 'its default is stopped').toBe(false)
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'renamePage', { folder: FOLDER, page: 'page-2', title: 'Empty states' }))
    const page = await screen.findByRole('button', { name: 'Page: Empty states' })
    expect(screen.queryByRole('textbox', { name: /A new title/ })).toBeNull()
    expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Page: /)

    await openMenu(page)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Empty states: more' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy link' }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(new URL(writeText.mock.calls[0]![0]).pathname + new URL(writeText.mock.calls[0]![0]).search).toBe(`/p/designs/${FOLDER}?page=page-2`)
  })

  test('a page\'s "…": Rename, Duplicate, Copy link and Delete, greyed while it is the only page; with several, Move up and Move down, each greyed at its end', async () => {
    const host = serving({ boards: [TODAY] })
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} />, host)
    await openMenu(await screen.findByRole('button', { name: 'Page: Page 1' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Page 1: more' }))
    const rows = async () => (await within(await screen.findByRole('menuitem', { name: 'Delete' }).then(row => row.closest<HTMLElement>('[role="menu"]')!)).findAllByRole('menuitem')).map(row => `${row.textContent}${row.getAttribute('aria-disabled') === 'true' ? ' (greyed)' : ''}`)
    expect(await rows()).toEqual(['Rename', 'Duplicate', 'Copy link', 'Delete (greyed)'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    cleanup()
    forgetRemembered()

    const two = serving({ pages: [HOME, FLOW] })
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} />, two)
    await openMenu(await screen.findByRole('button', { name: 'Page: Home' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Home: more' }))
    expect(await rows()).toEqual(['Rename', 'Duplicate', 'Copy link', 'Move up (greyed)', 'Move down', 'Delete'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }))
    await waitFor(() => expect(two.call).toHaveBeenCalledWith('p', 'movePage', { folder: FOLDER, page: 'home', to: 1 }))
    // Still the page open, now the second.
    await openMenu(await screen.findByRole('button', { name: 'Page: Home' }))
    expect((await screen.findAllByRole('menuitemradio')).map(row => row.textContent)).toEqual(['Checkout flow', 'Home'])
  })

  test('Delete asks first, saying its boards go too; deleted, the page before it opens, the canvas says so, and ⌘Z puts it back while that is the last thing done, once for one press', async () => {
    const host = serving({ pages: [HOME, FLOW] })
    window.history.replaceState(null, '', `/p/designs/${FOLDER}?page=flow`)
    renderWithHost(<DesignPage projectId="p" folder={FOLDER} />, host)
    await waitFor(() => expect(boardsShown()).toEqual(['a.html']))
    const ask = async () => {
      await openMenu(await screen.findByRole('button', { name: 'Page: Checkout flow' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Checkout flow: more' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
      return screen.findByRole('alertdialog')
    }
    let dialog = await ask()
    expect(within(dialog).getByRole('heading').textContent).toBe('Delete Checkout flow?')
    expect(dialog.textContent).toContain(`Its boards are deleted too. You can undo this with ${withMod('Z')} until you do anything else.`)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(host.call).not.toHaveBeenCalledWith('p', 'deletePage', expect.anything())

    dialog = await ask()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'deletePage', { folder: FOLDER, page: 'flow' }))
    expect((await screen.findByText(`Deleted Checkout flow. ${withMod('Z')} puts it back.`)).closest('[role="status"]')).toBeTruthy()
    await waitFor(() => expect(boardsShown()).toEqual(['today.html']))
    expect(screen.getByRole('button', { name: 'Page: Home' })).toBeTruthy()

    // The canvas's own ⌘Z does not hear the press that puts the page back.
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    try {
      fireEvent.keyDown(document.body, { key: 'z', metaKey: true })
      await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'restorePage', { folder: FOLDER, page: 'flow' }))
      expect(heard).not.toHaveBeenCalled()
      await waitFor(() => expect(boardsShown()).toEqual(['a.html']))
      expect(screen.queryByText(/Deleted Checkout flow/)).toBeNull()
      // Nothing deleted is left: the next ⌘Z is the canvas's.
      fireEvent.keyDown(document.body, { key: 'z', metaKey: true })
      expect(heard).toHaveBeenCalledTimes(1)
      expect(host.call.mock.calls.filter(call => call[1] === 'restorePage')).toHaveLength(1)

      // Something else done on the canvas since: the delete is the last thing done no more.
      fireEvent.click(within(await ask()).getByRole('button', { name: 'Delete' }))
      const said = await screen.findByText(`Deleted Checkout flow. ${withMod('Z')} puts it back.`)
      fireEvent.pointerDown(await screen.findByRole('button', { name: 'Today' }))
      await waitFor(() => expect(said.isConnected).toBe(false))
      fireEvent.keyDown(document.body, { key: 'z', metaKey: true })
      expect(heard).toHaveBeenCalledTimes(2)
      expect(host.call.mock.calls.filter(call => call[1] === 'restorePage')).toHaveLength(1)
    } finally {
      window.removeEventListener('keydown', heard)
    }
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
    sessions: ['session-1'],
    replies: [{ by: { name: 'Agent', session: 'session-1' }, at: '2026-12-12T10:02:00.000Z', text: 'Done: A2 has it green.', agent: true, changed: ['a.html'] }],
  }
  const OWED: Comment = { ...ASKED, id: 'c2', text: 'And the total bolder', replies: [] }
  const NOTE: Comment = { ...ASKED, id: 'c3', kind: 'note', text: 'Ask legal about the words', sessions: [], replies: [] }

  /** The Comments menu opened, and its list of all the comments. */
  const allComments = async () => {
    Element.prototype.getAnimations ??= () => []
    await openMenu(await screen.findByRole('button', { name: /^Comments/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Show all comments/ }))
    return screen.findByRole('region', { name: 'All comments' })
  }
  /** A comment's thread opened from its row in the list. */
  const openThread = async (text: RegExp) => {
    const list = await allComments()
    await waitFor(() => expect(within(list).getByRole('button', { name: text })).toBeTruthy())
    fireEvent.click(within(list).getByRole('button', { name: text }))
    return screen.findByRole('region', { name: new RegExp(`^Thread: ${text.source}`) })
  }

  test('Comments says how many answers are owed; its list has a row for each, who wrote it, when and where, its words and replies; a row opens its thread beside its pin, the agent’s answer by its session’s name, and a reply goes to the agent', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    const host = designsHost(
      (name, input) => {
        if (name === 'design') return design
        if (name === 'comments') return [ASKED, { ...OWED, at: [600, 400] }, { ...NOTE, at: [900, 600] }]
        if (name === 'reply') return { ok: true, comment: { ...OWED, replies: [{ by: { name: 'Ana Lee' }, at: '2026-12-12T11:00:00.000Z', text: String(input['text']) }] }, sent: 'session-1' }
        if (name === 'people') return (input['emails'] as string[]).map(email => ({ email, login: 'ana', avatar: 'https://avatars.example/ana.png' }))
        return null
      },
      [{ id: 'session-1', status: 'done', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }],
    )
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    expect(await screen.findByRole('button', { name: 'Comments: 1 waiting for the agent' })).toBeTruthy()
    const list = await allComments()
    await waitFor(() => expect([...list.querySelectorAll<HTMLElement>('[data-comment]')].map(row => row.dataset['comment'])).toEqual(['c3', 'c2', 'c1']))
    const row = list.querySelector<HTMLElement>('[data-comment="c1"]')!
    expect(row.textContent).toContain('Ana')
    expect(row.textContent).toContain('· A')
    expect(row.textContent).toContain('Make the button green')
    expect(row.textContent).toContain('1 reply')
    // Each writer by their picture, as the sidebar's Log has it: the git host's, for their email.
    await waitFor(() => expect(row.querySelector('img')?.getAttribute('src')).toBe('https://avatars.example/ana.png'))
    // Its row pointed at, its marks are drawn clearly on the canvas, though made in another view.
    expect(document.querySelector('[data-marks="c1"]')).toBeNull()
    fireEvent.pointerEnter(row)
    await waitFor(() => expect(document.querySelector('[data-marks="c1"]')).toBeTruthy())
    fireEvent.pointerLeave(row)
    expect(screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent, 'fitted: too small to read').toBe('34%')
    fireEvent.click(within(row).getByRole('button', { name: /Make the button green/ }))
    const thread = await screen.findByRole('region', { name: /^Thread: Make the button green/ })
    // The list stays open, the comment's row marked; the canvas zooms in on its pin, left of the list, and its thread stands between the two.
    expect(screen.getByRole('region', { name: 'All comments' })).toBe(list)
    expect(row.getAttribute('aria-current')).toBe('true')
    expect(list.querySelectorAll('[aria-current]')).toHaveLength(1)
    expect(screen.getByRole('button', { name: /^Zoom \d+%/ }).textContent).toBe('50%')
    const pin = document.querySelector<HTMLElement>('[data-pin="c1"]')!
    const [pinLeft, threadLeft] = [Number.parseFloat(pin.style.left), Number.parseFloat(thread.style.left)]
    expect(pinLeft).toBeGreaterThan(0)
    expect(threadLeft).toBeGreaterThan(pinLeft)
    expect(threadLeft + 320, 'the thread ends where the list, 320 wide and 8 from the right of 1000, starts').toBeLessThanOrEqual(1000 - 328)
    expect(thread.textContent).toContain('Done: A2 has it green.')
    expect(thread.textContent).toContain('Cart page design')
    fireEvent.click(within(thread).getByRole('button', { name: 'Close the thread' }))
    const owedThread = await openThread(/And the total bolder/)
    const reply = within(owedThread).getByRole('textbox', { name: 'Reply to the agent' })
    fireEvent.change(reply, { target: { value: 'Bolder still' } })
    fireEvent.keyDown(reply, { key: 'Enter' })
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'reply', { folder: '2026-12-11_cart', id: 'c2', text: 'Bolder still' }))
  })

  test('an ask of the whole design is no pin on the canvas: the list of comments and the history of asks hold it, and either opens its thread beside itself', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    const WHOLE: Comment = { ...ASKED, id: 'c7', board: 'today.html', at: [1264, 16], whole: true, text: 'Warmer colours everywhere', marks: [], replies: [] }
    const { element: _element, ...whole } = WHOLE
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(name => (name === 'design' ? design : name === 'comments' ? [ASKED, whole] : null)))
    const list = await allComments()
    const row = await waitFor(() => {
      const found = list.querySelector<HTMLElement>('[data-comment="c7"]')
      expect(found).toBeTruthy()
      return found!
    })
    expect(row.textContent).toContain('· The whole design')
    expect([...document.querySelectorAll<HTMLElement>('[data-pin]')].map(pin => pin.dataset['pin'])).toEqual(['c1'])
    fireEvent.click(within(row).getByRole('button', { name: /Warmer colours everywhere/ }))
    const thread = await screen.findByRole('region', { name: /^Thread: Warmer colours everywhere/ })
    expect(Number.parseFloat(thread.style.left) + 320, 'left of the list').toBeLessThanOrEqual(1000 - 328)
    expect(document.querySelector('[data-pin="c7"]')).toBeNull()
    fireEvent.click(within(thread).getByRole('button', { name: 'Close the thread' }))
    // The history of asks has it too.
    fireEvent.click(screen.getByRole('button', { name: 'Earlier requests' }))
    fireEvent.click(within(screen.getByRole('region', { name: 'Earlier requests' })).getByRole('button', { name: /Warmer colours everywhere/ }))
    expect(await screen.findByRole('region', { name: /^Thread: Warmer colours everywhere/ })).toBeTruthy()
  })

  test('on a canvas too narrow for the list and a thread side by side, the list makes way for the thread', async () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(560)
    try {
      const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
      renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(name => (name === 'design' ? design : name === 'comments' ? [ASKED] : null)))
      expect(await openThread(/Make the button green/)).toBeTruthy()
      expect(screen.queryByRole('region', { name: 'All comments' })).toBeNull()
    } finally {
      width.mockRestore()
    }
  })

  test('while the agent works on an ask: "Thinking…" over the toolbar, with Stop, which stops its session; in the thread that waits, a row of the agent’s, "Working…"; not working, the answer is owed', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    const answer = (name: string) => (name === 'design' ? design : name === 'comments' ? [{ ...OWED, sessions: ['session-1'] }] : null)
    const stopSession = vi.fn(async () => ({ ok: true as const }))
    const host = designsHost(answer, [{ id: 'session-1', status: 'running', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }], { stopSession })
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    const pill = await screen.findByRole('status', { name: '“Cart page design” is working on a request' })
    expect(pill.textContent).toBe('Thinking…')
    const thread = await openThread(/And the total bolder/)
    const row = thread.querySelector<HTMLElement>('[data-working]')!
    expect(row.textContent).toBe('Cart page designnowWorking…')
    expect(within(thread).queryByText(/Not answered/)).toBeNull()
    fireEvent.click(within(pill).getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(stopSession).toHaveBeenCalledWith('p', 'session-1'))
    // One that cannot be stopped says why.
    stopSession.mockResolvedValueOnce({ ok: false, error: 'It runs on another computer.' } as never)
    fireEvent.click(within(pill).getByRole('button', { name: 'Stop' }))
    expect(await screen.findByText('It runs on another computer.')).toBeTruthy()
    cleanup()

    // Its session ended, nobody is at work: the answer is owed, and nothing to stop.
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(answer, [{ id: 'session-1', status: 'done', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }]))
    const waiting = await openThread(/And the total bolder/)
    expect(within(waiting).getByText(/Not answered/)).toBeTruthy()
    expect(screen.queryByText('Thinking…')).toBeNull()
  })

  test('"Thinking…" shows from the moment an ask is sent to a session that had ended, its session waking; Stop pressed then stops the session once it is at work; then the pill follows the session', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    const answer = (name: string) => (name === 'design' ? design : name === 'comments' ? [{ ...OWED, made: new Date().toISOString() }] : null)
    let status: 'done' | 'running' = 'done'
    const sessions = vi.fn(async () => [{ id: 'session-1', status, startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }])
    const stopSession = vi.fn(async () => (status === 'running' ? { ok: true as const } : { ok: false as const, error: 'Nothing to stop.' }))
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(answer, sessions, { stopSession }))
    const pill = await screen.findByRole('status', { name: '“Cart page design” is working on a request' })
    expect(pill.textContent).toBe('Thinking…')
    // Nothing to stop yet: Stop waits for the session, and says nothing of it.
    fireEvent.click(within(pill).getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(stopSession).toHaveBeenCalledTimes(1))
    status = 'running'
    await waitFor(() => expect(stopSession).toHaveBeenCalledTimes(2), { timeout: 5_000 })
    expect(screen.queryByText('Nothing to stop.')).toBeNull()
    // Stopped, its session ended: nobody is at work on the ask, however fresh it is.
    status = 'done'
    await waitFor(() => expect(screen.queryByText('Thinking…')).toBeNull(), { timeout: 5_000 })
  }, 15_000)

  test('an ask whose session is not seen at work in time is on its way no more: no "Thinking…", its answer owed', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    const made = new Date(Date.now() - WAKING_MS + 1_500).toISOString()
    const answer = (name: string) => (name === 'design' ? design : name === 'comments' ? [{ ...OWED, made }] : null)
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(answer, [{ id: 'session-1', status: 'done', startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }]))
    expect(await screen.findByText('Thinking…')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Thinking…')).toBeNull(), { timeout: 3_000 })
    expect(within(await openThread(/And the total bolder/)).getByText(/Not answered/)).toBeTruthy()
  })

  test('the list of asks says a fresh ask is on its way, "Sending…", until its session is at work, "Working…"; only one not taken up in time is "Not answered", with Ask again', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    let made = new Date().toISOString()
    const answer = (name: string) => (name === 'design' ? design : name === 'comments' ? [{ ...OWED, made }] : name === 'reply' ? { ok: true, comment: OWED, sent: 'session-1' } : null)
    let status: 'done' | 'running' = 'done'
    const sessions = vi.fn(async () => [{ id: 'session-1', status, startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }])
    const asks = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Earlier requests' }))
      return screen.getByRole('region', { name: 'Earlier requests' })
    }
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(answer, sessions))
    const list = await asks()
    await waitFor(() => expect(list.textContent).toContain('Sending…'))
    expect(list.querySelector('.animate-spin')).not.toBeNull()
    expect(list.textContent).not.toContain('Not answered')
    expect(within(list).queryByRole('button', { name: 'Ask again' })).toBeNull()
    status = 'running'
    await waitFor(() => expect(list.textContent).toContain('Working…'), { timeout: 5_000 })
    cleanup()
    forgetRemembered()

    // Its session never came: once the time an ask is on its way is over, it is not answered, and can be asked again.
    status = 'done'
    made = new Date(Date.now() - WAKING_MS + 1_500).toISOString()
    const host = designsHost(answer, sessions)
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    const late = await asks()
    await waitFor(() => expect(late.textContent).toContain('Sending…'))
    await waitFor(() => expect(late.textContent).toContain('Not answered'), { timeout: 3_000 })
    expect(late.querySelector('.animate-spin')).toBeNull()
    fireEvent.click(within(late).getByRole('button', { name: 'Ask again' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'reply', { folder: '2026-12-11_cart', id: 'c2', text: 'And the total bolder' }))
  }, 15_000)

  test('a session just started for an ask, not listed at first, is asked for again within a couple of seconds: "Thinking…" shows soon', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    const answer = (name: string) => (name === 'design' ? design : name === 'comments' ? [{ ...OWED, sessions: ['session-1'] }] : null)
    // Not listed for its first second.
    const since = Date.now()
    const sessions = vi.fn(async () => (Date.now() - since < 1_000 ? [] : [{ id: 'session-1', status: 'running' as const, startedAt: '2026-12-11T10:00:00.000Z', title: 'Cart page design' }]))
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, designsHost(answer, sessions))
    expect(await screen.findByRole('status', { name: '“Cart page design” is working on a request' }, { timeout: 3_500 })).toBeTruthy()
  })

  test('an ask whose session is gone starts a new session with it, and the comment says it went there', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'gone' })
    const startSession = vi.fn(async () => ({ ok: true as const, sessionId: 'session-9' }))
    const host = designsHost(
      name => {
        if (name === 'design') return design
        if (name === 'comment') return { ok: true, comment: { ...OWED, id: 'c9', sessions: undefined }, start: { prompt: 'Ana commented on the design…', title: 'Design: Cart page options' } }
        if (name === 'started') return { ok: true, comment: { ...OWED, id: 'c9', sessions: ['session-9'] } }
        return null
      },
      [],
      { startSession },
    )
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    fireEvent.click(await screen.findByRole('button', { name: 'A · Side' }))
    fireEvent.click(within(await screen.findByRole('toolbar', { name: 'Actions for the whole of A · Side' })).getByRole('button', { name: 'Comment' }))
    const card = await screen.findByRole('dialog', { name: 'Comment' })
    fireEvent.change(within(card).getByRole('textbox'), { target: { value: 'Bigger' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(startSession).toHaveBeenCalledWith('p', 'Ana commented on the design…', { land: false, title: 'Design: Cart page options' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'started', { folder: '2026-12-11_cart', id: 'c9', session: 'session-9' }))
  })

  test('the list holds the open threads, the resolved, your own or all, and the canvas pins the ones listed; the menu hides the pins, or resolves them all', async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
    const RESOLVED = { ...ASKED, id: 'c4', at: [900, 600] as [number, number], text: 'Settled last week', resolved: { by: { name: 'Ben' }, at: '2026-12-12T12:00:00.000Z' } }
    let all: Comment[] = [{ ...ASKED, mine: true } as Comment, { ...OWED, at: [600, 400] }, RESOLVED]
    const host = designsHost((name, input) => {
      if (name === 'design') return design
      if (name === 'comments') return all
      if (name === 'resolve') {
        all = all.map(each => (each.id === input['id'] ? { ...each, resolved: { by: { name: 'Ana Lee' }, at: '2026-12-12T13:00:00.000Z' } } : each))
        return { ok: true, comment: OWED }
      }
      return null
    })
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    const list = await allComments()
    const listedNow = () => [...list.querySelectorAll<HTMLElement>('[data-comment]')].map(row => row.dataset['comment'])
    const pinned = () => [...document.querySelectorAll<HTMLElement>('[data-pin]')].map(pin => pin.dataset['pin']).sort()
    await waitFor(() => expect(listedNow()).toEqual(['c2', 'c1']))
    expect(pinned(), 'the open ones are pinned').toEqual(['c1', 'c2'])
    const pickShown = async (was: string, to: RegExp) => {
      await openMenu(within(list).getByRole('button', { name: `Which comments: ${was}` }))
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
    // A long list scrolls in its own box.
    expect(list.querySelector('ul')!.className).toContain('overflow-y-auto')
    fireEvent.click(within(list).getByRole('button', { name: 'Close the comments' }))
    // The pins hidden: the threads stay listed.
    await openMenu(screen.getByRole('button', { name: /^Comments/ }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Hide comment pins' }))
    await waitFor(() => expect(pinned()).toEqual([]))
    await openMenu(screen.getByRole('button', { name: /^Comments/ }))
    fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'Hide comment pins' }))
    await waitFor(() => expect(pinned()).toEqual(['c1', 'c2', 'c4']))
    // Resolve all: every thread not resolved yet.
    await openMenu(screen.getByRole('button', { name: /^Comments/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Resolve all' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'resolve', { folder: '2026-12-11_cart', id: 'c2', resolved: true }))
    expect(host.call).toHaveBeenCalledWith('p', 'resolve', { folder: '2026-12-11_cart', id: 'c1', resolved: true })
    expect(host.call).not.toHaveBeenCalledWith('p', 'resolve', expect.objectContaining({ id: 'c4' }))
  })

  test("under the agent's answer: Undo takes the answer out and is taken back with Redo; Rethink this asks for a different try, on a thread's last answer only", async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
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
        return { ok: true, comment: all[0], sent: 'session-1' }
      }
      return null
    })
    renderWithHost(<DesignPage projectId="p" folder="2026-12-11_cart" />, host)
    // No answer, nothing to undo or try again.
    let thread = await openThread(/And the total bolder/)
    expect(within(thread).queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(within(thread).queryByRole('button', { name: 'Rethink this' })).toBeNull()
    thread = await openThread(/No boards kept/)
    expect(within(thread).queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(within(thread).getByRole('button', { name: 'Rethink this' })).toBeTruthy()
    // Each answer has its Undo; only the thread's last one a different try.
    thread = await openThread(/Round the corners/)
    expect(within(thread).getAllByRole('button', { name: 'Undo' })).toHaveLength(2)
    expect(within(thread).getAllByRole('button', { name: 'Rethink this' })).toHaveLength(1)
    expect(thread.querySelectorAll('[data-answer-actions]')[0]!.textContent).toBe('Undo')

    thread = await openThread(/Make the button green/)
    fireEvent.click(within(thread).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'undo', { folder: '2026-12-11_cart', id: 'c1', reply: 0, undone: true }))
    expect(await within(thread).findByText('Undone by Sam')).toBeTruthy()
    expect(within(thread).queryByRole('button', { name: 'Undo' })).toBeNull()
    fireEvent.click(within(thread).getByRole('button', { name: 'Redo' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'undo', { folder: '2026-12-11_cart', id: 'c1', reply: 0, undone: false }))
    expect(await within(thread).findByRole('button', { name: 'Undo' })).toBeTruthy()

    fireEvent.click(within(thread).getByRole('button', { name: 'Rethink this' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'rethink', { folder: '2026-12-11_cart', id: 'c1' }))
    // Asked again, the thread waits on the agent: nothing to try again until it answers.
    expect(await within(thread).findByText('Try this a different way.')).toBeTruthy()
    expect(within(thread).queryByRole('button', { name: 'Rethink this' })).toBeNull()
    expect(within(thread).getByText(/Not answered/)).toBeTruthy()
  }, 15_000)

  test("an answer that comes while the page is open is said at the canvas's foot, with its Undo, or Read when nothing changed; the clock in the bar lists every ask, the newest first; a link to a comment opens its thread", async () => {
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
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
    expect(words.textContent).toContain('The agent replied and changed nothing')
    fireEvent.click(within(words).getByRole('button', { name: 'Read' }))
    expect(await screen.findByRole('region', { name: /^Thread: Which title/ })).toBeTruthy()
    fireEvent.click(within(words).getByRole('button', { name: 'Close' }))
    expect(document.querySelector('[data-landed="c3:-1"]')).toBeNull()

    // The clock lists every ask, the newest first; an ask's words open its thread.
    fireEvent.click(screen.getByRole('button', { name: 'Earlier requests' }))
    const list = screen.getByRole('region', { name: 'Earlier requests' })
    // Under its button, at the canvas's top right, as the list of comments is: not at its left.
    expect(list.className).toMatch(/\bright-2\b/)
    expect(list.className).not.toMatch(/\bleft-/)
    expect(within(list).getAllByRole('listitem').map(item => item.getAttribute('data-ask'))).toEqual(['c3:-1', 'c2:-1', 'c1:-1'])
    fireEvent.click(within(list).getByRole('button', { name: /Make the button green/ }))
    expect(await screen.findByRole('region', { name: /^Thread: Make the button green/ })).toBeTruthy()
    fireEvent.click(within(list).getByRole('button', { name: 'Close the earlier requests' }))
    expect(screen.queryByRole('region', { name: 'Earlier requests' })).toBeNull()
    // It and the list of comments open at the same corner: one takes the other's place.
    fireEvent.click(screen.getByRole('button', { name: 'Earlier requests' }))
    expect((await allComments()).className).toMatch(/\bright-2\b/)
    expect(screen.queryByRole('region', { name: 'Earlier requests' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Earlier requests' }))
    expect(screen.getByRole('region', { name: 'Earlier requests' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'All comments' })).toBeNull()
  }, 15_000)

  test('a thread is resolved by its tick; its "…" edits it for who wrote it and deletes it for who may', async () => {
    Element.prototype.getAnimations ??= () => []
    const design = listed('2026-12-11_cart', { title: 'Cart page options', session: 'session-1' })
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
    // Someone else's: no "…" at all; a note you may delete but did not write: Delete alone.
    let thread = await openThread(/Make the button green/)
    expect(within(thread).queryByRole('button', { name: 'More' })).toBeNull()
    thread = await openThread(/Ask legal about the words/)
    await openMenu(within(thread).getByRole('button', { name: 'More' }))
    expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Delete'])
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Delete' }), { key: 'Escape' })

    thread = await openThread(/And the total bolder/)
    await openMenu(within(thread).getByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
    const words = within(thread).getByRole('textbox', { name: 'Comment text' }) as HTMLTextAreaElement
    expect(words.value).toBe('And the total bolder')
    fireEvent.change(words, { target: { value: 'And the total much bolder' } })
    fireEvent.click(within(thread).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'edit', { folder: '2026-12-11_cart', id: 'c2', text: 'And the total much bolder' }))
    await waitFor(() => expect(thread.textContent).toContain('And the total much bolder'))
    expect(thread.textContent).toContain('edited')

    // Resolved, it leaves the open ones, and the canvas, once closed.
    expect(document.querySelector('[data-pin="c2"]')).toBeTruthy()
    fireEvent.click(within(thread).getByRole('button', { name: 'Resolve' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'resolve', { folder: '2026-12-11_cart', id: 'c2', resolved: true }))
    fireEvent.click(within(thread).getByRole('button', { name: 'Close the thread' }))
    await waitFor(() => expect(document.querySelector('[data-pin="c2"]')).toBeNull())

    thread = await openThread(/Ask legal about the words/)
    await openMenu(within(thread).getByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(host.call).toHaveBeenCalledWith('p', 'remove', { folder: '2026-12-11_cart', id: 'c3' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: /^Thread: Ask legal/ })).toBeNull())
  })
})
