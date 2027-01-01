import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { ChatNote, ChatPane } from '../../../../ui/dashboard/components/ChatPane.js'
import { EventList } from './EventList.js'

// The test DOM lays nothing out: an element's height is what `heights` says for its test id, and
// the scroll bar is as wide as `scrollBar` says. The observers are stand-ins a test fires by hand.
let heights: Record<string, number> = {}
let scrollBar = 0
let observers: { fire: () => void; targets: Element[] }[] = []
const resize = (target: Element) => act(() => observers.filter(o => o.targets.includes(target)).forEach(o => o.fire()))
const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON: () => ({}) })

beforeEach(() => {
  heights = { 'chat-bottom': 96.5 }
  scrollBar = 11
  observers = []
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) { return rect(0, heights[this.dataset['testid'] ?? ''] ?? 0) }
  // Only an element styled as the chat's scroller is has a scroll bar to measure: its box, and its box without the bar (`clientWidth`, 0 here).
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get(this: HTMLElement) { return ['scrollbar-thin', 'scrollbar-gutter-stable'].every(cls => this.classList.contains(cls)) ? scrollBar : 0 } })
  vi.stubGlobal('ResizeObserver', class {
    readonly targets: Element[] = []
    constructor(readonly fire: () => void) { observers.push(this) }
    observe(target: Element) { this.targets.push(target) }
    disconnect() { observers = observers.filter(o => o !== this) }
  })
})
afterEach(() => {
  cleanup()
  // What a test put on the prototype over the browser's own goes with it.
  for (const name of ['getBoundingClientRect', 'offsetWidth', 'clientHeight', 'scrollHeight', 'scrollTo']) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name]
  vi.unstubAllGlobals()
})

const pane = () => screen.getByTestId('chat-pane')
const room = (name: string) => pane().style.getPropertyValue(name)

describe('ChatPane', () => {
  test('the page says the room the message box\'s bar takes, and again when the bar changes its size', () => {
    render(<ChatPane top={<b>top bar</b>} bottom={<b>message box</b>}><p>chat</p></ChatPane>)
    // To the part of a pixel: the chat's room ends where the bar starts.
    expect(room('--chat-bottom')).toBe('96.5px')
    // A question opens above the message box: the bar is taller.
    heights['chat-bottom'] = 400
    resize(screen.getByTestId('chat-bottom'))
    expect(room('--chat-bottom')).toBe('400px')
  })

  test('on a touch screen the chat ends where the message box starts: a phone draws its scroll bar the chat\'s whole height', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }))
    render(<ChatPane top={<b>top bar</b>} bottom={<b>message box</b>}><p>chat</p></ChatPane>)
    expect(room('--chat-bar')).toBe('96.5px')
    // The chat keeps no room for the bar: it is not under it.
    expect(room('--chat-bottom')).toBe('0px')
    expect(screen.getByTestId('chat-bottom').parentElement!.className.split(' ')).toContain('pointer-coarse:pb-(--chat-bar)')
  })

  test('the top bar lies over the chat\'s start, as Claude Code\'s: see-through and blurred, short of the scroll bar, which is drawn over the page\'s whole height', () => {
    render(<ChatPane top={<b>top bar</b>} bottom={<b>message box</b>}><p>chat</p></ChatPane>)
    const top = screen.getByTestId('chat-top')
    // The chat and the message box share one room, the chat under the bar; the top bar lies over that room.
    const chat = screen.getByText('chat').parentElement!
    const layer = chat.parentElement!
    expect(layer.parentElement).toBe(pane())
    expect(top.parentElement).toBe(layer)
    expect(top.className.split(' ')).toEqual(expect.arrayContaining(['absolute', 'top-0', 'left-0', 'right-(--chat-edge)', 'z-20', 'bg-background/80', 'backdrop-blur-md']))
    // What is in the bar runs on over the scroll bar's strip to the window's edge, its line with it: one line, drawn once.
    expect(screen.getByTestId('chat-top-row').className.split(' ')).toEqual(['-mr-(--chat-edge)', 'pointer-coarse:-mr-(--chat-scroll-bar)'])
    // The room is a layer of its own: a popup the dashboard opens over the page stays over the message box's bar.
    expect(layer.className.split(' ')).toEqual(expect.arrayContaining(['relative', 'isolate', 'min-h-0', 'flex-1', 'overflow-hidden']))
    expect(screen.getByTestId('chat-bottom').parentElement).toBe(chat)
    // The room the top bar takes is written for the chat to start under it.
    expect(room('--chat-top')).toBe('0px')
    // In the page's order: the top bar, the chat, the message box.
    expect(document.body.textContent).toBe('top barchatmessage box')
  })

  test('a column beside the chat stands under the top bar, which then runs over both, as Claude Code\'s over its details; what is in the bar runs to the window\'s edge either way', () => {
    render(<ChatPane top={<b>top bar</b>} bottom={<b>message box</b>} side={<p>activity</p>}><p>chat</p></ChatPane>)
    const column = screen.getByRole('complementary', { name: 'Activity panel' })
    // Under the bar however tall it is: with the session's details open it has a second row.
    expect(column.className.split(' ')).toEqual(expect.arrayContaining(['mt-(--chat-head)', 'w-80', 'border-l']))
    expect(screen.getByTestId('chat-top').className.split(' ')).toEqual(expect.arrayContaining(['right-0']))
    expect(screen.getByTestId('chat-top-row').className).toBe('')
    expect(document.body.textContent).toBe('top barchatmessage boxactivity')
    // The bar runs over the chat's scroll bar there: the chat starts under it, so its bar is never behind the top bar.
    heights = { 'chat-top': 44, 'chat-bottom': 96.5 }
    cleanup()
    render(<ChatPane top={<b>top bar</b>} bottom={<b>message box</b>} side={<p>activity</p>}><p>chat</p></ChatPane>)
    expect(screen.getByText('chat').parentElement!.className.split(' ')).toContain('mt-(--chat-head)')
    expect([room('--chat-head'), room('--chat-top')]).toEqual(['44px', '0px'])
  })

  test('the message box\'s bar lies over the chat and stops short of its scroll bar; a scroll bar that lies over the content takes no room, and the bar still leaves it a strip', () => {
    const { unmount } = render(<ChatPane top={<b>top bar</b>} bottom={<b>message box</b>}><p>chat</p></ChatPane>)
    const bar = screen.getByTestId('chat-bottom').className.split(' ')
    expect(bar).toEqual(expect.arrayContaining(['absolute', 'bottom-0', 'left-0', 'right-(--chat-edge)']))
    // Its fill starts 8 down, where the message box's room starts: over that the chat shows, so its words run up to the box (his pick).
    expect(bar).toContain('bg-[linear-gradient(transparent_--spacing(2),var(--background)_--spacing(2))]')
    expect(bar).not.toContain('bg-background')
    // As much more on its left as it leaves past the scroll bar, so the message box stays centered under the chat.
    expect(bar).toContain('pl-[calc(var(--chat-edge)_-_var(--chat-scroll-bar))]')
    // A phone's chat ends above the bar: no strip there.
    expect(bar).toEqual(expect.arrayContaining(['pointer-coarse:right-(--chat-scroll-bar)', 'pointer-coarse:pl-0']))
    // A scroll bar with room of its own: the bar stops at it exactly, so the chat and the box share both edges.
    expect(room('--chat-scroll-bar')).toBe('11px')
    expect(room('--chat-edge')).toBe('11px')
    unmount()
    scrollBar = 0
    render(<ChatPane top={<b>top bar</b>} bottom={<b>message box</b>}><p>chat</p></ChatPane>)
    expect(room('--chat-scroll-bar')).toBe('0px')
    expect(room('--chat-edge')).toBe('12px')
  })

  test('a bar too tall for the chat\'s room scrolls inside itself', () => {
    render(<ChatPane top={null} bottom={null} />)
    expect(screen.getByTestId('chat-bottom').className.split(' ')).toEqual(expect.arrayContaining(['max-h-full', 'overflow-y-auto']))
  })

  test('no fade lies over the chat above the message box: the chat ends at the box (his pick)', () => {
    render(<ChatPane top={<b>top bar</b>} bottom={<b>message box</b>}><p>chat</p></ChatPane>)
    const chatRoom = screen.getByText('chat').parentElement!
    expect([...chatRoom.querySelectorAll<HTMLElement>('[aria-hidden]')].filter(el => el.className.includes('to-transparent'))).toEqual([])
  })

  test('a note stands in the middle of the room the message box leaves', () => {
    render(<ChatPane top={null} bottom={null}><ChatNote>Loading agent…</ChatNote></ChatPane>)
    const note = screen.getByText('Loading agent…').className.split(' ')
    expect(note).toEqual(expect.arrayContaining(['place-items-center', 'pb-(--chat-bottom)']))
    expect(note).not.toContain('pt-(--chat-top)')
  })
})

describe('the chat\'s rows and the message box over their end', () => {
  const said = (text: string) => ({ kind: 'driver', event: { type: 'text', text } })
  const ended = [{ kind: 'driver', event: { type: 'start', prompt: 'Say hi' } }, ...Array.from({ length: 12 }, (_, at) => said(`reply ${at}`)), { kind: 'end', ok: true }] as SessionEvent[]
  const viewport = () => document.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
  const content = () => document.querySelector<HTMLElement>('[data-slot="message-scroller-content"]')!
  const spacer = () => content().querySelector<HTMLElement>('[data-message-scroller-spacer]')!
  // The content's children in the order they are drawn: the rows, the room at the end, the scroller's spacer.
  const drawn = () => {
    const children = [...content().children] as HTMLElement[]
    const rows = children.filter(child => child !== spacer() && child.dataset['testid'] !== 'log-end-room')
    return [...rows, screen.getByTestId('log-end-room'), ...(spacer().hidden ? [] : [spacer()])]
  }

  test('the rows start under the top bar and end above the message box, and the browser\'s own scrolling keeps clear of both', () => {
    render(<EventList events={ended} projectId="p1" />)
    expect(content().className.split(' ')).toEqual(expect.arrayContaining(['px-4', 'pt-[calc(var(--chat-top,0px)+1rem)]']))
    const end = screen.getByTestId('log-end-room')
    // The message box's room and 16 more: no room is kept for "Jump to latest", which is not shown at the end (his pick).
    expect(end.className.split(' ')).toContain('h-[calc(var(--chat-bottom,0px)+1rem)]')
    expect(viewport().className.split(' ')).toContain('scroll-pb-(--chat-bottom)')
    expect(viewport().className.split(' ')).toContain('scroll-pt-(--chat-top)')
    // "Jump to latest" stands above the message box, and nowhere else; it never lies over a bar.
    const button = document.querySelector<HTMLElement>('[data-slot="message-scroller-button"]')!.className.split(' ')
    expect(button).toContain('data-[direction=end]:bottom-[calc(var(--chat-bottom,0px)+1.25rem)]')
    expect(button).not.toContain('data-[direction=end]:bottom-3')
    // A small round button with an arrow and no words, as Claude Code on the web's: filled as the message box is, a thin edge, a soft shadow.
    const jump = screen.getByRole('button', { name: 'Jump to latest', hidden: true })
    expect(jump.className.split(' ')).toEqual(expect.arrayContaining(['size-8', 'rounded-full', 'bg-card', 'border-(--box-edge)']))
    expect(jump.className).not.toMatch(/bg-muted\/|backdrop-blur/)
    expect(jump.textContent).toBe('')
    expect(document.querySelector('[data-slot="message-scroller"]')!.className.split(' ')).toContain('isolate')
  })

  test('the room at the end is the list\'s first element and is drawn last, the scroller\'s spacer after it', () => {
    render(<EventList events={ended} projectId="p1" />)
    const end = screen.getByTestId('log-end-room')
    expect(content().firstElementChild).toBe(end)
    expect(end.className.split(' ')).toContain('order-9998')
    expect(spacer().className.split(' ')).toContain('order-last')
  })

  // The browser keeps the first row of the page in the view where it was when a row above it
  // grows: the room, first and at the end, kept the end still and pushed an opened steps line up.
  test('the room at the end is never the row the browser holds in place', () => {
    render(<EventList events={ended} projectId="p1" />)
    expect(screen.getByTestId('log-end-room').className.split(' ')).toContain('[overflow-anchor:none]')
  })

  // A layout for the real scroller: every drawn child of the list is 100 tall, the viewport 500.
  const layOut = () => {
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this === viewport()) return rect(0, 500)
      if (this.parentElement !== content()) return rect(0, 0)
      const at = drawn().indexOf(this)
      return at < 0 ? rect(0, 0) : rect(at * 100 - viewport().scrollTop, 100)
    }
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get(this: HTMLElement) { return this === viewport() ? 500 : 0 } })
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get(this: HTMLElement) { return this === viewport() ? (drawn().length - (spacer().hidden ? 0 : 1)) * 100 + (spacer().hidden ? 0 : Number.parseFloat(spacer().style.height || '0')) : 0 } })
    HTMLElement.prototype.scrollTo = function (this: HTMLElement, to?: ScrollToOptions | number) { this.scrollTop = typeof to === 'object' ? (to.top ?? 0) : 0 } as typeof HTMLElement.prototype.scrollTo
  }

  test('a message sent lands at the end, under the last answer: the log goes there from a reader scrolled up, and lifts nothing to the top', async () => {
    layOut()
    const { rerender } = render(<EventList events={ended} projectId="p1" stick={false} openAt="end" />)
    // Opened at its end: the room at the end is the last thing in view.
    await waitFor(() => expect(screen.getByTestId('log-end-room').getBoundingClientRect().bottom).toBe(500))
    // The reader scrolls up, then sends.
    viewport().scrollTop = 0
    rerender(<EventList events={ended} projectId="p1" stick={false} openAt="end" sending="And now this" working />)
    const sent = () => screen.getByText('And now this').closest<HTMLElement>('[data-message-id]')!
    await waitFor(() => expect(screen.getByTestId('log-end-room').getBoundingClientRect().bottom).toBe(500))
    // In view, just above the room at the end: the scroller kept no empty room under it.
    expect(sent().getBoundingClientRect().bottom).toBeLessThanOrEqual(screen.getByTestId('log-end-room').getBoundingClientRect().top)
    expect(spacer().hidden).toBe(true)
  })

  describe('a chat opened on a plan that waits for a yes', () => {
    const plan = (text: string) => [
      { kind: 'driver', event: { type: 'start', prompt: 'Plan it' } },
      said(text),
      { kind: 'choice', id: 'question', title: 'Go ahead?', options: [{ id: 'opt:0', label: 'Yes' }, { id: 'opt:1', label: 'No' }] },
      { kind: 'end', ok: false, waiting: true },
    ] as SessionEvent[]
    const reply = (text: string) => screen.getByText(text).closest<HTMLElement>('[data-message-id]')!
    // As the layout above, but the plan's row is as tall as `tall` says.
    const layOutTall = (tall: string, height: number) => {
      layOut()
      const heightOf = (el: HTMLElement) => el.contains(screen.queryByText(tall)) && el.dataset['messageId'] ? height : 100
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        if (this === viewport()) return rect(0, 500)
        if (this.parentElement !== content()) return rect(0, 0)
        const rows = drawn()
        const at = rows.indexOf(this)
        return at < 0 ? rect(0, 0) : rect(rows.slice(0, at).reduce((top, row) => top + heightOf(row), 0) - viewport().scrollTop, heightOf(this))
      }
      Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get(this: HTMLElement) { return this === viewport() ? drawn().reduce((all, row) => all + (row === spacer() ? Number.parseFloat(spacer().style.height || '0') : heightOf(row)), 0) : 0 } })
    }

    test('a plan taller than the view opens at its top, its first line read before the card', () => {
      layOutTall('A long plan', 900)
      render(<EventList events={plan('A long plan')} projectId="p1" sessionId="r1" />)
      expect(reply('A long plan').getBoundingClientRect().top).toBe(0)
    })

    test('a plan that fits opens at the end, the card in view', () => {
      layOutTall('A short plan', 100)
      render(<EventList events={plan('A short plan')} projectId="p1" sessionId="r1" />)
      expect(screen.getByTestId('log-end-room').getBoundingClientRect().bottom).toBe(500)
    })
  })

  describe('a chat at its end when its rows get less room', () => {
    // The view is 500 tall from its first layout on: the list reads it as it comes to the page.
    beforeEach(() => Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get(this: HTMLElement) { return this.matches('[data-slot="message-scroller-viewport"]') ? 500 : 0 } }))
    // The viewport as a test sets it: how tall the list is, how tall the view, where it is scrolled to.
    const view = (scroll: { height: number; shown: number; top: number }) => {
      const el = viewport()
      Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scroll.height })
      Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => scroll.shown })
      Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => scroll.top, set: (to: number) => void (scroll.top = Math.min(to, scroll.height - scroll.shown)) })
      return scroll
    }
    // The list is taller by what the message box's bar took, and the room at its end says so as an element that changed its size does.
    const grow = (scroll: { height: number }, by: number) => {
      heights['log-end-room'] = (heights['log-end-room'] ?? 0) + by
      scroll.height += by
      resize(screen.getByTestId('log-end-room'))
    }
    // The view is shorter by what the top bar took of the page, and says so as a view that changed its size does.
    const shorten = (scroll: { shown: number }, by: number) => {
      scroll.shown -= by
      resize(viewport())
    }
    const list = () => {
      heights['log-end-room'] = 104
      render(<EventList events={ended} projectId="p1" stick={false} openAt="end" />)
    }

    test('it stays at its end: a question opened over the message box does not cover its last rows', () => {
      list()
      const scroll = view({ height: 2000, shown: 500, top: 1500 })
      grow(scroll, 300)
      expect(scroll.top).toBe(1800)
    })

    test('a notice that comes under the top bar makes the view shorter, and pushes its last rows under the message box no more than a question does', () => {
      list()
      const scroll = view({ height: 2000, shown: 500, top: 1500 })
      shorten(scroll, 33)
      expect(scroll.top).toBe(1533)
      // Both in one frame, as when the details open under the top bar while a question opens over the message box.
      heights['log-end-room'] = 304
      scroll.height += 200
      shorten(scroll, 40)
      expect(scroll.top).toBe(1773)
    })

    test('a bar that gets shorter and a view that gets taller are nothing to act on', () => {
      list()
      // A few pixels from its end, which still counts as at it: only room that was lost moves the view.
      const scroll = view({ height: 2000, shown: 500, top: 1495 })
      grow(scroll, -50)
      expect(scroll.top).toBe(1495)
      shorten(scroll, -30)
      expect(scroll.top).toBe(1495)
    })

    test('a chat shorter than its view is left at its top when rows make it longer, though the bar grew before', () => {
      list()
      const scroll = view({ height: 500, shown: 500, top: 0 })
      // The list fills the view whatever its rows take: the bar grows by 40, and nothing scrolls yet.
      heights['log-end-room'] = 144
      resize(screen.getByTestId('log-end-room'))
      // Rows then make the list longer than the view, and the view a little shorter: only that little is lost.
      scroll.height += 30
      shorten(scroll, 2)
      expect(scroll.top).toBe(0)
    })

    test('a chat a little way from its end is left where it is, however much room is lost', () => {
      list()
      const scroll = view({ height: 2000, shown: 500, top: 1400 })
      grow(scroll, 300)
      expect(scroll.top).toBe(1400)
      shorten(scroll, 60)
      expect(scroll.top).toBe(1400)
    })

    test('a chat scrolled away from its end is left where it is', () => {
      list()
      const scroll = view({ height: 2000, shown: 500, top: 700 })
      grow(scroll, 300)
      expect(scroll.top).toBe(700)
      shorten(scroll, 33)
      expect(scroll.top).toBe(700)
    })

    test('a chat that comes with its page opens at its end: the bar is measured after the list has opened', () => {
      // With no bar measured yet the list has its own room only.
      heights['log-end-room'] = 8
      render(<ChatPane top={null} bottom={null}><EventList events={ended} projectId="p1" stick={false} openAt="end" /></ChatPane>)
      expect(room('--chat-bottom')).toBe('96.5px')
      // The list opened at its end before the page said the bar's room; the room then came.
      const scroll = view({ height: 2000, shown: 500, top: 1500 })
      grow(scroll, 96.5)
      expect(scroll.top).toBe(1596.5)
    })
  })
})

// Recorded on a session (2026-12-03): at the end of the chat, an answer streaming in pieces faster
// than the page caught up, and the page stood still from then on, the rest below the fold, with no
// arrow. Only the person scrolling may stop the chat following its end.
describe('the chat follows what the agent writes until the person scrolls away', () => {
  const working = [
    { kind: 'driver', event: { type: 'start', prompt: 'go' } },
    { kind: 'driver', event: { type: 'text', text: 'On it.' } },
  ] as SessionEvent[]

  /** The chat's scroll box, laid out by hand: its content `height` tall, `client` of it in view, scrolled to `top`. */
  function laidOut() {
    const view = screen.getByRole('region', { name: 'Agent output' })
    const box = { height: 1000, client: 500, top: 500 }
    Object.defineProperty(view, 'scrollHeight', { configurable: true, get: () => box.height })
    Object.defineProperty(view, 'clientHeight', { configurable: true, get: () => box.client })
    Object.defineProperty(view, 'scrollTop', { configurable: true, get: () => box.top, set: (top: number) => void (box.top = Math.min(top, box.height - box.client)) })
    // The scroller's own moves, as a browser makes them.
    Object.defineProperty(view, 'scrollTo', { configurable: true, value: ({ top }: { top: number }) => void (box.top = Math.min(top, box.height - box.client)) })
    const grow = (by: number) => {
      box.height += by
      for (const target of [view, ...view.children]) resize(target)
    }
    const scrolled = (top: number) => {
      box.top = top
      act(() => void view.dispatchEvent(new Event('scroll')))
    }
    return { view, box, grow, scrolled, gap: () => box.height - box.top - box.client }
  }

  test("growth never stops it, nor the page's state of the session going quiet mid-answer; a wheel that leaves the end does, and coming back to the end follows again", () => {
    const { rerender } = render(<EventList events={working} projectId="p1" working stick />)
    const { view, grow, scrolled, gap } = laidOut()
    grow(24)
    expect(gap()).toBe(0)
    // A second piece lands before the page caught up with the first: still no hand on the page.
    scrolled(1024 - 500 - 32)
    grow(32)
    expect(gap()).toBe(0)
    // The page's state of the session says it is not going, for a moment, mid-answer.
    rerender(<EventList events={working} projectId="p1" working={false} stick={false} />)
    for (let piece = 0; piece < 20; piece++) grow(30)
    expect(gap()).toBe(0)
    // The person's wheel takes the page up: from then on it stays where they put it.
    act(() => void view.dispatchEvent(new Event('wheel')))
    scrolled(200)
    grow(40)
    expect(view.scrollTop).toBe(200)
    // Back at the end by hand: it follows again.
    act(() => void view.dispatchEvent(new Event('wheel')))
    scrolled(view.scrollHeight - view.clientHeight)
    grow(40)
    expect(gap()).toBe(0)
  })

  test('text selected past its edge takes it up as a wheel does, and so does the middle button; a click never does', () => {
    render(<EventList events={working} projectId="p1" working stick />)
    const { view, grow, scrolled, gap } = laidOut()
    const row = screen.getByText('On it.')
    const toEnd = () => {
      act(() => void view.dispatchEvent(new Event('wheel')))
      scrolled(view.scrollHeight - view.clientHeight)
      vi.setSystemTime(Date.now() + 2000)
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    toEnd()
    fireEvent.pointerDown(row)
    fireEvent.pointerUp(row)
    scrolled(view.scrollTop - 30)
    grow(40)
    expect(gap()).toBe(0)
    toEnd()
    fireEvent.pointerDown(row)
    scrolled(200)
    grow(40)
    expect(view.scrollTop).toBe(200)
    fireEvent.pointerUp(row)
    toEnd()
    fireEvent.pointerDown(row, { button: 1 })
    fireEvent.pointerUp(row, { button: 1 })
    scrolled(150)
    grow(40)
    expect(view.scrollTop).toBe(150)
    vi.useRealTimers()
  })

  test('an agent that goes again by itself leaves a reader elsewhere where they are, and is followed by one at the end; a message sent goes to the end', () => {
    const page = (stick: boolean, sending?: string) => <EventList events={working} projectId="p1" openAt="end" working={stick} stick={stick} sending={sending} />
    const { rerender } = render(page(false))
    const { grow, scrolled, view, gap } = laidOut()
    act(() => void view.dispatchEvent(new Event('wheel', { bubbles: true })))
    scrolled(100)
    rerender(page(true))
    grow(40)
    expect(view.scrollTop).toBe(100)
    rerender(page(true, 'and the footer'))
    grow(40)
    expect(gap()).toBe(0)
    rerender(page(false))
    scrolled(view.scrollHeight - view.clientHeight)
    rerender(page(true))
    grow(40)
    expect(gap()).toBe(0)
  })

  test('brought to its end by "Jump to latest", it still follows once a wheel is turned on there', () => {
    render(<EventList events={working} projectId="p1" working stick />)
    const { view, grow, scrolled, gap } = laidOut()
    act(() => void view.dispatchEvent(new Event('wheel')))
    scrolled(100)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 2000)
    scrolled(view.scrollHeight - view.clientHeight)
    act(() => void view.dispatchEvent(new Event('wheel')))
    grow(40)
    expect(gap()).toBe(0)
    vi.useRealTimers()
  })

  test('an ended chat opened away from its end stays where it opened as it grows', () => {
    render(<EventList events={working} projectId="p1" stick={false} />)
    const { grow, box } = laidOut()
    box.top = 100
    grow(50)
    expect(box.top).toBe(100)
  })
})
