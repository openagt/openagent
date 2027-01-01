import type { SessionEvent } from '../../../src/log/session-event.js'
import type { LogWindow } from '../../../src/log/log-window.js'
import type { ReactElement, ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render as rendered, renderHook, screen, waitFor } from '@testing-library/react'
import { ModulesContext, mountedOf } from '@openagt/ui/module/testing'
import { SAMPLE_CALLS } from '../../test-utils.js'

// A long session's page (`src/log/log-window.ts`): it holds the end of the session's log, reads the lines
// before as the reader scrolls up to them, keeps each row the same row as they land, and reads what
// a command printed when its row is opened.

const openEvents = vi.hoisted(() => vi.fn())
const log = vi.hoisted(() => vi.fn())
const logBefore = vi.hoisted(() => vi.fn())
const callDetail = vi.hoisted(() => vi.fn())
vi.mock('../lib/open-events.js', () => ({ openEvents }))
vi.mock('../../parts/server.js', () => ({ projectSessions: { log, logBefore, callDetail }, sessionsServer: { agents: async () => [{ id: 'claude-code', label: 'Claude Code', models: { models: [] } }], naming: async () => true } }))

const { useLiveEvents } = await import('../lib/use-live-events.js')
const { useSessionFeed } = await import('../lib/use-session-feed.js')
const { EventList } = await import('./EventList.js')
const { SessionCalls, ToolCalls } = await import('./ToolCalls.js')
const { CallDetails } = await import('../lib/call-details.js')

afterEach(() => {
  cleanup()
  for (const mock of [openEvents, log, logBefore, callDetail]) mock.mockReset()
})

const prompt = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'start', prompt: text } })
const said = (text: string): SessionEvent => ({ kind: 'driver', event: { type: 'text', text } })
const window = (from: number, turns: number, events: SessionEvent[], earlier: SessionEvent[] = []): LogWindow => ({ from, turns, earlier, sent: [], events })

/** A stream stub: what the page listens with, to push frames at. */
function fakeChannel() {
  const listeners: Array<(event: unknown) => void> = []
  return {
    channel: { listen: (cb: (event: unknown) => void) => listeners.push(cb), close: () => {}, onClose: () => {} },
    push: (...events: unknown[]) => act(() => events.forEach(event => listeners.forEach(cb => cb(event)))),
  }
}

/** The tab goes out of sight, or comes back. */
function sight(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
}

describe('the feed of a long session', () => {
  test('holds the end of the log, by its place in it, and follows from there', async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    const { result } = renderHook(() => useLiveEvents('p1', 'session-a'))
    await waitFor(() => expect(openEvents).toHaveBeenCalledWith('p1', 'session-a', undefined))
    ch.push({ kind: 'stream-window', from: 800, turns: 8, earlier: [{ kind: 'usage', costUsd: 2 }] }, prompt('nine'), said('answer nine'), { kind: 'stream-sync' })
    expect(result.current.window).toMatchObject({ from: 800, turns: 8, earlier: [{ kind: 'usage', costUsd: 2 }] })
    expect(result.current.events).toEqual([prompt('nine'), said('answer nine')])
    ch.push(said('and more'))
    expect(result.current.window.from).toBe(800)
    expect(result.current.events).toHaveLength(3)
  })

  test('lines that do not meet the ones held are not put before them: a hole in the log is never shown as none', async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    logBefore.mockResolvedValue(window(600, 6, [prompt('seven')]))
    const { result } = renderHook(() => useLiveEvents('p1', 'session-a'))
    await waitFor(() => expect(openEvents).toHaveBeenCalled())
    ch.push({ kind: 'stream-window', from: 800, turns: 8, earlier: [] }, prompt('nine'), { kind: 'stream-sync' })
    await act(async () => result.current.loadOlder(800))
    expect(result.current.window.from).toBe(800)
    expect(result.current.events).toEqual([prompt('nine')])
  })

  test('reads the batch before the first line shown, and puts it before the lines held', async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    let land!: (batch: LogWindow) => void
    logBefore.mockReturnValue(new Promise<LogWindow>(resolve => (land = resolve)))
    const { result } = renderHook(() => useLiveEvents('p1', 'session-a'))
    await waitFor(() => expect(openEvents).toHaveBeenCalled())
    ch.push({ kind: 'stream-window', from: 800, turns: 8, earlier: [] }, prompt('nine'), { kind: 'stream-sync' })
    const held = result.current.events[0]

    act(() => result.current.loadOlder(800))
    expect(logBefore).toHaveBeenCalledWith('p1', { sessionId: 'session-a', before: 800 })
    expect(result.current.loadingOlder).toBe(true)
    // Asked once: the reader is still at the top while it is on its way.
    act(() => result.current.loadOlder(800))
    expect(logBefore).toHaveBeenCalledTimes(1)

    await act(async () => land(window(797, 6, [prompt('seven'), said('answer seven'), prompt('eight')])))
    expect(result.current.loadingOlder).toBe(false)
    expect(result.current.window).toMatchObject({ from: 797, turns: 6 })
    expect(result.current.events).toEqual([prompt('seven'), said('answer seven'), prompt('eight'), prompt('nine')])
    expect(result.current.events[3]).toBe(held)
    // What the session writes next still lands at the end.
    ch.push(said('answer nine'))
    expect(result.current.events.at(-1)).toEqual(said('answer nine'))
    expect(result.current.window.from).toBe(797)
  })

  test('a read back further than the batch on its way is asked once that batch lands: a jump to a message not read yet is not lost (#2990)', async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    let land!: (batch: LogWindow) => void
    logBefore.mockReturnValueOnce(new Promise<LogWindow>(resolve => (land = resolve))).mockResolvedValue(window(0, 0, [prompt('one'), ...Array.from({ length: 796 }, (_, at) => said(`step ${at}`))]))
    const { result } = renderHook(() => useLiveEvents('p1', 'session-a'))
    await waitFor(() => expect(openEvents).toHaveBeenCalled())
    ch.push({ kind: 'stream-window', from: 800, turns: 8, earlier: [] }, prompt('nine'), { kind: 'stream-sync' })

    // The chat's top asks for the batch before; the jump to the first message, for the lines back to it.
    act(() => result.current.loadOlder(800))
    act(() => result.current.loadOlder(1))
    // Asked again by the chat's top as it stays in sight: no further back than the batch on its way.
    act(() => result.current.loadOlder(800))
    expect(logBefore).toHaveBeenCalledTimes(1)

    await act(async () => land(window(797, 8, [said('a word of turn eight'), said('another'), said('and another')])))
    expect(logBefore).toHaveBeenCalledTimes(2)
    expect(logBefore).toHaveBeenLastCalledWith('p1', { sessionId: 'session-a', before: 1, upTo: 797 })
    await waitFor(() => expect(result.current.window.from).toBe(0))
    expect(result.current.events[0]).toEqual(prompt('one'))
    expect(result.current.events.at(-1)).toEqual(prompt('nine'))
  })

  test('a read asked for while a batch is on its way, and reached by that batch, is not asked again', async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    let land!: (batch: LogWindow) => void
    logBefore.mockReturnValueOnce(new Promise<LogWindow>(resolve => (land = resolve)))
    const { result } = renderHook(() => useLiveEvents('p1', 'session-a'))
    await waitFor(() => expect(openEvents).toHaveBeenCalled())
    ch.push({ kind: 'stream-window', from: 800, turns: 8, earlier: [] }, prompt('nine'), { kind: 'stream-sync' })

    act(() => result.current.loadOlder(800))
    act(() => result.current.loadOlder(799))
    await act(async () => land(window(797, 6, [prompt('seven'), said('answer seven'), prompt('eight')])))
    expect(result.current.window.from).toBe(797)
    expect(logBefore).toHaveBeenCalledTimes(1)
  })

  test('a stream opened again replays from the first line held, so the lines read on a scroll up stay', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    logBefore.mockResolvedValue(window(798, 6, [prompt('seven'), prompt('eight')]))
    const { result } = renderHook(() => useLiveEvents('p1', 'session-a'))
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    first.push({ kind: 'stream-window', from: 800, turns: 8, earlier: [] }, prompt('nine'), { kind: 'stream-sync' })
    await act(async () => result.current.loadOlder(800))
    expect(result.current.window.from).toBe(798)

    try {
      sight('hidden')
      sight('visible')
      await waitFor(() => expect(openEvents).toHaveBeenLastCalledWith('p1', 'session-a', 798))
      second.push({ kind: 'stream-window', from: 798, turns: 6, earlier: [] }, prompt('seven'), prompt('eight'), prompt('nine'), said('answer nine'), { kind: 'stream-sync' })
      expect(result.current.window.from).toBe(798)
      expect(result.current.events).toEqual([prompt('seven'), prompt('eight'), prompt('nine'), said('answer nine')])
    } finally {
      sight('visible')
    }
  })

  test("an ended session's record and its stream are compared by where they end, and the one shown reaches as far back as either", async () => {
    // The record: the last turn. The stream: the same turn, and the turn before it, read on a scroll up.
    const last = [prompt('nine'), said('answer nine'), { kind: 'end', ok: true } as SessionEvent]
    log.mockResolvedValue(window(800, 8, last))
    const channel = window(798, 6, [prompt('seven'), prompt('eight'), ...last])
    const { result, rerender } = renderHook(({ feed }: { feed: LogWindow }) => useSessionFeed('p1', 'session-a', false, feed, true), { initialProps: { feed: channel } })
    await waitFor(() => expect(result.current.archived).not.toBeNull())
    // The stream holds more lines and ends at the same one: it is not ahead of the record.
    expect(result.current.feedLive).toBe(false)
    expect(result.current.window).toMatchObject({ from: 798, turns: 6 })
    expect(result.current.shown).toHaveLength(5)
    // A line past the record's end is.
    rerender({ feed: { ...channel, events: [...channel.events, prompt('ten')] } })
    expect(result.current.shown.at(-1)).toEqual(prompt('ten'))
    expect(result.current.feedLive).toBe(true)
  })
})

const render = (ui: ReactElement, read?: (id: string) => Promise<{ output?: string }>) =>
  rendered(ui, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ModulesContext.Provider value={mountedOf({})}>
        <SessionCalls.Provider value={SAMPLE_CALLS}>
          <CallDetails.Provider value={read}>{children}</CallDetails.Provider>
        </SessionCalls.Provider>
      </ModulesContext.Provider>
    ),
  })

const rowIds = () => [...screen.getByLabelText('Agent output').querySelectorAll('[data-message-id]')].map(row => row.getAttribute('data-message-id'))
/** Two animation frames, after which the chat asks for the lines before it when the reader is at its top. */
const twoFrames = () => act(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

describe('the chat of a long session', () => {
  const SETUP = { workspace: '/repo', branch: 'agent-x', driver: 'claude-code', elsewhere: false }
  const tail = [prompt('nine'), said('answer nine')]

  test('asks for the lines before its first row as the reader nears it, with a mark that moves while they are read', async () => {
    const onOlder = vi.fn()
    const { rerender } = render(<EventList events={tail} before={window(800, 8, [])} onOlder={onOlder} stick={false} />)
    expect(screen.getByTestId('older-lines')).toBeTruthy()
    expect(screen.queryByRole('status', { name: 'Loading earlier messages' })).toBeNull()
    // jsdom's chat is at its top: there is nothing above to scroll to, so it is asked for at once.
    await twoFrames()
    expect(onOlder).toHaveBeenCalledTimes(1)

    rerender(<EventList events={tail} before={window(800, 8, [])} onOlder={onOlder} loadingOlder stick={false} />)
    expect(screen.getByRole('status', { name: 'Loading earlier messages' })).toBeTruthy()
    // Not asked again while the batch is on its way, whatever the reader scrolls.
    fireEvent.scroll(screen.getByLabelText('Agent output'))
    await twoFrames()
    expect(onOlder).toHaveBeenCalledTimes(1)

    // The batch landed and the reader is still near the top: the one before it is asked for.
    rerender(<EventList events={[prompt('eight'), said('answer eight'), ...tail]} before={window(600, 7, [])} onOlder={onOlder} stick={false} />)
    await twoFrames()
    expect(onOlder).toHaveBeenCalledTimes(2)
  })

  test('a turn the reader opened stays the open one as the lines before it land', () => {
    const step = (id: string): SessionEvent => ({ kind: 'driver', event: { type: 'action', label: 'Bash', detail: `echo ${id}`, id } })
    const two = [step('two'), said('answer two'), ...tail]
    const { rerender } = render(<EventList events={two} before={window(800, 8, [])} onOlder={vi.fn()} stick={false} />)
    fireEvent.click(screen.getByRole('button', { name: /^Worked/ }))
    expect(screen.getByRole('button', { name: /echo two/ })).toBeTruthy()
    rerender(<EventList events={[step('one'), said('answer one'), prompt('two'), ...two]} before={window(797, 7, [])} onOlder={vi.fn()} stick={false} />)
    expect(screen.queryByRole('button', { name: /echo one/ })).toBeNull()
    expect(screen.getByRole('button', { name: /echo two/ })).toBeTruthy()
  })

  test('reads a few screens ahead of the top, so a scroll up that goes on never stops at it, batch after batch', async () => {
    const onOlder = vi.fn()
    const { rerender } = render(<EventList events={tail} before={window(800, 8, [])} onOlder={onOlder} stick={false} />)
    const view = screen.getByLabelText('Agent output')
    let top = 9000
    Object.defineProperty(view, 'clientHeight', { configurable: true, get: () => 900 })
    Object.defineProperty(view, 'scrollHeight', { configurable: true, get: () => 9900 })
    Object.defineProperty(view, 'scrollTop', { configurable: true, get: () => top, set: value => void (top = value) })
    await twoFrames()
    expect(onOlder).not.toHaveBeenCalled()
    // Scrolling up, two and a half screens from the top: the batch before is read now, not at the top.
    top = 2250
    fireEvent.scroll(view)
    expect(onOlder).toHaveBeenCalledTimes(1)
    // It landed above the reader, whose place moved down with it, out of reach of the new top: nothing more is read.
    top = 5250
    fireEvent.scroll(view)
    rerender(<EventList events={[prompt('eight'), said('answer eight'), ...tail]} before={window(600, 7, [])} onOlder={onOlder} stick={false} />)
    await twoFrames()
    expect(onOlder).toHaveBeenCalledTimes(1)
    // They scroll on up, within a few screens of the new top: the next one is read.
    top = 2500
    fireEvent.scroll(view)
    expect(onOlder).toHaveBeenCalledTimes(2)
  })

  test('a chat that fills its view and opens near its top reads nothing until the reader scrolls up: a long run of folded turns read its whole log', async () => {
    const onOlder = vi.fn()
    render(<EventList events={tail} before={window(800, 8, [])} onOlder={onOlder} stick={false} />)
    const view = screen.getByLabelText('Agent output')
    let top = 1200
    Object.defineProperty(view, 'clientHeight', { configurable: true, get: () => 900 })
    Object.defineProperty(view, 'scrollHeight', { configurable: true, get: () => 2100 })
    Object.defineProperty(view, 'scrollTop', { configurable: true, get: () => top, set: value => void (top = value) })
    await twoFrames()
    // Standing at its end, within a few screens of its top: nothing read.
    expect(onOlder).not.toHaveBeenCalled()
    // Its place moved down (rows drawn above): still nothing.
    top = 1400
    fireEvent.scroll(view)
    expect(onOlder).not.toHaveBeenCalled()
    // The reader scrolls up: the batch before is read.
    top = 1000
    fireEvent.scroll(view)
    expect(onOlder).toHaveBeenCalledTimes(1)
  })

  test('a reader who scrolled up to the top has the next batch read as each lands, while they are still near it: a wheel at the very top says nothing', async () => {
    const onOlder = vi.fn()
    const { rerender } = render(<EventList events={tail} before={window(800, 8, [])} onOlder={onOlder} stick={false} />)
    const view = screen.getByLabelText('Agent output')
    let top = 9000
    Object.defineProperty(view, 'clientHeight', { configurable: true, get: () => 900 })
    Object.defineProperty(view, 'scrollHeight', { configurable: true, get: () => 9900 })
    Object.defineProperty(view, 'scrollTop', { configurable: true, get: () => top, set: value => void (top = value) })
    await twoFrames()
    top = 0
    fireEvent.scroll(view)
    expect(onOlder).toHaveBeenCalledTimes(1)
    // A small batch lands: the reader's place moves down a little, still near the top.
    top = 120
    rerender(<EventList events={[prompt('eight'), said('answer eight'), ...tail]} before={window(600, 7, [])} onOlder={onOlder} stick={false} />)
    await twoFrames()
    expect(onOlder).toHaveBeenCalledTimes(2)
    // One that puts them out of reach: nothing more until they scroll up again.
    top = 6000
    fireEvent.scroll(view)
    rerender(<EventList events={[prompt('seven'), said('answer seven'), prompt('eight'), said('answer eight'), ...tail]} before={window(400, 6, [])} onOlder={onOlder} stick={false} />)
    await twoFrames()
    expect(onOlder).toHaveBeenCalledTimes(2)
  })

  test('a log shown from its first line has no such mark and asks for nothing', async () => {
    const onOlder = vi.fn()
    render(<EventList events={tail} before={window(0, 0, [])} onOlder={onOlder} stick={false} />)
    await twoFrames()
    expect(screen.queryByTestId('older-lines')).toBeNull()
    expect(onOlder).not.toHaveBeenCalled()
  })

  test('a row is the same row once the lines before it are read: known by its place in the whole log', () => {
    const { rerender } = render(<EventList events={tail} before={window(800, 8, [])} stick={false} />)
    expect(rowIds()).toEqual(['turn:9', '801'])
    const reply = screen.getByText('answer nine')
    rerender(<EventList events={[prompt('eight'), said('answer eight'), ...tail]} before={window(798, 7, [])} stick={false} />)
    expect(rowIds()).toEqual(['turn:8', '799', 'turn:9', '801'])
    expect(screen.getByText('answer nine')).toBe(reply)
  })

  test('lines that start after the first are of a session set up long ago: while its agent works, the last row is "Thinking", no step of a set-up', () => {
    const { rerender } = render(<EventList events={[prompt('nine')]} before={window(0, 0, [])} setup={SETUP} working stick={false} />)
    expect(screen.getByRole('status').textContent).toContain('Starting')
    rerender(<EventList events={[prompt('nine')]} before={window(800, 8, [])} setup={SETUP} working stick={false} />)
    expect(screen.getByRole('status').textContent).toContain('Thinking')
    expect(screen.getByRole('status').textContent).not.toContain('Starting')
  })

  test('lines cut out of a turn are that turn: nothing moves under a later prompt', () => {
    const events = [said('half way'), { kind: 'driver', event: { type: 'action', label: 'Edit', detail: '/repo/b.ts', id: 'e2' } } as SessionEvent, said('all done'), { kind: 'driver', event: { type: 'result', text: 'all done' } } as SessionEvent]
    render(<EventList events={events} before={window(40, 1, [], [prompt('the long one')])} setup={SETUP} stick={false} />)
    // The turn is over: its line, then what the agent said last. With no prompt among them, nothing is the "first turn" to gather under.
    expect(rowIds().slice(0, 2)).toEqual(['fold-before', '42'])
  })
})

describe('a command of a long session', () => {
  const held = { type: 'action' as const, label: 'Bash', detail: 'pnpm test --run', whole: 'pnpm test\n  --run', id: 't1', output: { text: '', held: true as const } }

  test('what it printed is read when its row is opened, not before', async () => {
    const read = vi.fn(async () => ({ output: '12 passed' }))
    render(<ToolCalls steps={[held]} />, read)
    expect(read).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ran pnpm test --run' }))
    // Its command shows at once, whole, and a mark while what it printed is read.
    expect(screen.getByLabelText('Command').textContent).toBe('pnpm test\n  --run')
    expect(screen.getByRole('status', { name: 'Loading the output' })).toBeTruthy()
    await waitFor(() => expect(screen.getByLabelText('Output').textContent).toBe('12 passed'))
    expect(read).toHaveBeenCalledWith('t1')
    expect(screen.queryByRole('status', { name: 'Loading the output' })).toBeNull()
  })

  test('a read that failed says so, and the row keeps its command', async () => {
    render(<ToolCalls steps={[held]} />, async () => Promise.reject(new Error('gone')))
    fireEvent.click(screen.getByRole('button', { name: 'Ran pnpm test --run' }))
    await waitFor(() => expect(screen.getByText('Could not load the output.')).toBeTruthy())
    expect(screen.getByLabelText('Command').textContent).toBe('pnpm test\n  --run')
  })

  test('a call sent whole is shown as it is, and nothing is read', () => {
    const read = vi.fn(async () => ({}))
    render(<ToolCalls steps={[{ type: 'action', label: 'Bash', detail: 'ls', id: 't2', output: { text: 'a.ts' } }]} />, read)
    fireEvent.click(screen.getByRole('button', { name: 'Ran ls' }))
    expect(screen.getByLabelText('Output').textContent).toBe('a.ts')
    expect(read).not.toHaveBeenCalled()
  })
})
