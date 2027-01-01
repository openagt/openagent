import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { SILENT_AT_MOST_MS } from '../../../src/in-dashboard/events-address.js'
import { forgetRemembered } from '../../../../ui/dashboard/lib/use-async.js'
import { useLiveEvents } from './use-live-events.js'

// A session's page catches up by itself after its stream went away without a word: a laptop that
// slept, a network that changed, a tab left in the background. Such a stream never ends nor
// fails, and the page showed "Working for 22m" over a session long done until a reload. Here the feed
// and its stream are the page's own, over a `fetch` that stands in for OpenAgent.

const encoder = new TextEncoder()
const frame = (value: unknown): Uint8Array => encoder.encode(`data: ${JSON.stringify(value)}\n\n`)

/** A stream of events that sends `values` and then stays open, saying nothing more, as a dropped connection does; `more` sends more on it. */
function openStream(values: unknown[]): { response: Response; more: (chunk: string) => void } {
  let more: (chunk: string) => void = () => {}
  const body = new ReadableStream<Uint8Array>({
    start: controller => {
      for (const value of values) controller.enqueue(frame(value))
      more = chunk => controller.enqueue(encoder.encode(chunk))
    },
  })
  return { response: new Response(body, { headers: { 'content-type': 'text/event-stream' } }), more: chunk => more(chunk) }
}

function Feed() {
  const { events, lost } = useLiveEvents('p1', 'session-1')
  return <span data-testid="feed">{`${events.map(e => (e.kind === 'log' ? e.message : e.kind)).join(',')} ${lost ? 'lost' : 'live'}`}</span>
}
const feed = () => screen.getByTestId('feed').textContent

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
})

afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('a stream that went silent is taken for dropped and opened again: the replay brings what the session did meanwhile, its end too', async () => {
  const first = openStream([{ kind: 'log', message: 'working' }, { kind: 'stream-sync' }])
  const second = openStream([{ kind: 'log', message: 'working' }, { kind: 'log', message: 'done' }, { kind: 'end', ok: true }, { kind: 'stream-sync' }])
  const fetched = vi.fn().mockResolvedValueOnce(first.response).mockResolvedValueOnce(second.response)
  vi.stubGlobal('fetch', fetched)
  render(<Feed />)
  await wait(0)
  expect(feed()).toBe('working live')

  // OpenAgent's "still there" keeps it open however long the session says nothing.
  await wait(SILENT_AT_MOST_MS - 1_000)
  first.more(': still\n\n')
  await wait(SILENT_AT_MOST_MS - 1_000)
  expect(fetched).toHaveBeenCalledTimes(1)
  expect(feed()).toBe('working live')

  // Then nothing at all: the stream is dropped, said to be, and opened again from the lines held.
  await wait(1_000)
  expect(feed()).toBe('working lost')
  await wait(1_000)
  expect(fetched).toHaveBeenCalledTimes(2)
  expect(String(fetched.mock.calls[1]![0])).toContain('from=0')
  expect(feed()).toBe('working,done,end live')
})

test('a stream asked for and never answered is asked for again', async () => {
  const answered = openStream([{ kind: 'log', message: 'done' }, { kind: 'stream-sync' }])
  const fetched = vi
    .fn()
    // Sent on a connection that is gone: no answer, no refusal, until it is given up.
    .mockImplementationOnce((_url: string, init: RequestInit) => new Promise((_answer, refuse) => init.signal!.addEventListener('abort', () => refuse(new DOMException('aborted', 'AbortError')))))
    .mockResolvedValueOnce(answered.response)
  vi.stubGlobal('fetch', fetched)
  render(<Feed />)
  await wait(SILENT_AT_MOST_MS - 1)
  expect(fetched).toHaveBeenCalledTimes(1)
  await wait(1)
  expect(feed()).toBe(' lost')
  await wait(1_000)
  expect(fetched).toHaveBeenCalledTimes(2)
  expect(feed()).toBe('done live')
})
