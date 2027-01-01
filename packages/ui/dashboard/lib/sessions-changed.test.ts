import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

/** The page's one stream to OpenAgent, as a test drives it. */
class FakeStream {
  static made: FakeStream[] = []
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((message: { data: string }) => void) | null = null
  closed = false
  constructor(readonly url: URL) {
    FakeStream.made.push(this)
  }
  close(): void {
    this.closed = true
    this.onclose?.()
  }
  open(): void {
    act(() => this.onopen?.())
  }
  tell(projectId: string): void {
    act(() => this.onmessage?.({ data: JSON.stringify({ kind: 'sessions', projectId }) }))
  }
  tellPrs(): void {
    act(() => this.onmessage?.({ data: JSON.stringify({ kind: 'prs' }) }))
  }
}

/** `stream` drops, as when OpenAgent restarts: the one the page opens in its place, a moment later. */
function again(stream: FakeStream): FakeStream {
  const before = FakeStream.made.length
  act(() => stream.onclose?.())
  expect(FakeStream.made).toHaveLength(before)
  vi.advanceTimersByTime(10_000)
  expect(FakeStream.made).toHaveLength(before + 1)
  return FakeStream.made.at(-1)!
}

beforeEach(() => {
  FakeStream.made = []
  vi.stubGlobal('WebSocket', FakeStream)
  vi.useFakeTimers()
  vi.resetModules()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test("a read of one project's sessions is told of that project's changes, and of every project's when the stream opened again", async () => {
  const { onSessionsChanged } = await import('./sessions-changed.js')
  const shop: number[] = []
  const any: number[] = []
  const stopShop = onSessionsChanged('shop', change => shop.push(change))
  const stopAny = onSessionsChanged(undefined, change => any.push(change))
  // One stream for the page, however many read.
  expect(FakeStream.made.map(stream => stream.url.href)).toEqual(['ws://localhost:3000/_rpc/changes'])
  let stream = FakeStream.made[0]!
  stream.open()
  expect([shop, any]).toEqual([[], []])
  stream.tell('blog')
  stream.tell('shop')
  // One number per change, the same to each read told of it.
  expect(shop).toEqual([2])
  expect(any).toEqual([1, 2])
  // It dropped and opened again: what changed meanwhile is read by all.
  stream = again(stream)
  stream.open()
  expect(shop).toEqual([2, 3])
  stopShop()
  stopAny()
  // Nobody reads: the stream is let go, and not opened again.
  expect(stream.closed).toBe(true)
  vi.advanceTimersByTime(10_000)
  expect(FakeStream.made).toHaveLength(2)
})

test('a pull request that moved is read again by every read that shows one together: the lists of sessions, whatever their project, and the reads of a session\'s own request', async () => {
  const { onPrsChanged, onSessionsChanged } = await import('./sessions-changed.js')
  const shop: number[] = []
  const pr: number[] = []
  const stopShop = onSessionsChanged('shop', change => shop.push(change))
  const stopPr = onPrsChanged(change => pr.push(change))
  let stream = FakeStream.made[0]!
  stream.open()
  stream.tell('shop')
  expect([shop, pr]).toEqual([[1], []])
  stream.tellPrs()
  expect([shop, pr]).toEqual([[1, 2], [2]])
  // It dropped and opened again: a request's read reads again too.
  stream = again(stream)
  stream.open()
  expect(pr).toEqual([2, 3])
  stopShop()
  expect(stream.closed).toBe(false)
  stopPr()
  expect(stream.closed).toBe(true)
})

test('a read of the sessions polls slowly only while OpenAgent tells of every change', async () => {
  const { onSessionsChanged, useSessionsPace, TOLD_EVERY_MS } = await import('./sessions-changed.js')
  const { result } = renderHook(() => useSessionsPace(2000))
  expect(result.current).toBe(2000)
  const stop = onSessionsChanged('shop', () => {})
  FakeStream.made[0]!.open()
  expect(result.current).toBe(TOLD_EVERY_MS)
  act(() => FakeStream.made[0]!.onclose?.())
  expect(result.current).toBe(2000)
  stop()
})
