import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'

// Record what the feed subscribes to. The channel never sends; we only care about addressing.
const openEvents = vi.hoisted(() => vi.fn())
vi.mock('./open-events.js', () => ({ openEvents }))

const { useLiveEvents } = await import('./use-live-events.js')

afterEach(() => {
  cleanup()
  openEvents.mockReset()
  vi.useRealTimers()
})

/** A channel stub that records its callbacks so a test can push events and drop the stream. */
function fakeChannel() {
  const callbacks: Array<(err?: Error) => void> = []
  const listeners: Array<(event: unknown) => void> = []
  return {
    channel: {
      listen: (cb: (event: unknown) => void) => listeners.push(cb),
      close: () => {},
      onClose: (cb: (err?: Error) => void) => callbacks.push(cb),
    },
    push: (event: unknown) => listeners.forEach(cb => cb(event)),
    dropWith: (err?: Error) => callbacks.forEach(cb => cb(err)),
  }
}

function Probe({ projectId, sessionId: sessionId }: { projectId: string | null; sessionId?: string | null }) {
  const { lost } = useLiveEvents(projectId, sessionId)
  return <span>{lost ? 'lost' : 'live'}</span>
}

// #770: right after Start, the agent's row does not exist yet. The feed used to subscribe with no session
// id in that window, which resolves server-side to the project root — so a newly started agent showed
// the PREVIOUS agent's log for a beat before correcting itself. The shell passes the id it got back
// from Start, so there is no window where the feed is pointed at the wrong log.
describe('useLiveEvents addressing (#770)', () => {
  test('subscribes to the session it was given', async () => {
    openEvents.mockResolvedValue(fakeChannel().channel)
    render(<Probe projectId="p1" sessionId="2026-07-19T13-00-00-000Z" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledWith('p1', '2026-07-19T13-00-00-000Z', undefined))
  })

  test('resubscribes when the selected session changes, so two sessions never share a feed', async () => {
    openEvents.mockResolvedValue(fakeChannel().channel)
    const { rerender } = render(<Probe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledWith('p1', 'session-a', undefined))
    rerender(<Probe projectId="p1" sessionId="session-b" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledWith('p1', 'session-b', undefined))
  })

  test('no session id subscribes to nothing: OpenAgent streams no session for none', () => {
    render(<Probe projectId="p1" />)
    expect(openEvents).not.toHaveBeenCalled()
  })
})

// #948: a dead stream used to be silent — events just stopped. An errored close must flip `lost`
// and retry; a clean close is the server being done on purpose (an unknown project) and
// must do neither.
describe('useLiveEvents stream loss (#948)', () => {
  test('an errored close reports the stream lost and resubscribes', async () => {
    const first = fakeChannel()
    openEvents.mockResolvedValue(first.channel)
    render(<Probe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(screen.getByText('lost')).toBeTruthy())
    // The retry resubscribes on its own and recovers.
    await waitFor(() => expect(openEvents.mock.calls.length).toBeGreaterThan(1), { timeout: 3000 })
    await waitFor(() => expect(screen.getByText('live')).toBeTruthy(), { timeout: 3000 })
  })

  test('a clean close neither alarms nor retries', async () => {
    const first = fakeChannel()
    openEvents.mockResolvedValue(first.channel)
    render(<Probe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    first.dropWith()
    // Give a would-be retry room to fire, then assert it did not.
    await new Promise(resolve => setTimeout(resolve, 1200))
    expect(openEvents).toHaveBeenCalledTimes(1)
    expect(screen.getByText('live')).toBeTruthy()
  })

  test('a failed subscribe reports the stream lost and keeps trying', async () => {
    openEvents.mockRejectedValueOnce(new Error('OpenAgent is down')).mockResolvedValue(fakeChannel().channel)
    render(<Probe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(screen.getByText('lost')).toBeTruthy())
    await waitFor(() => expect(screen.getByText('live')).toBeTruthy(), { timeout: 3000 })
  })
})

// A resumed session (#762) appends a second `session` boundary to the SAME journal. An agent's own
// tail (#749) holds nothing but that agent, so its feed must keep everything — slicing at the last
// `session` hid the whole pre-resume transcript for as long as the agent was live.
describe('useLiveEvents session scoping', () => {
  const log = (message: string) => ({ kind: 'log', message })

  function FeedProbe({ projectId, sessionId: sessionId }: { projectId: string | null; sessionId?: string | null }) {
    const { events } = useLiveEvents(projectId, sessionId)
    return <span data-testid="feed">{events.map(e => (e.kind === 'log' ? e.message : e.kind)).join(',')}</span>
  }
  const feed = () => screen.getByTestId('feed').textContent

  test("a session's own feed keeps the transcript from before a resume's session boundary", async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    render(<FeedProbe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    ch.push(log('a'))
    ch.push({ kind: 'session' })
    ch.push(log('b'))
    ch.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,session,b'))
  })
})

// #1383: every subscribe replays the whole log before following live. Blanking the feed while
// that replay re-streamed was the mid-session flicker — the lost banner cleared on resubscribe, then
// the feed sat empty until the replay caught up. A reconnect now buffers the replay and swaps
// atomically on the server's stream-sync marker, and at no other moment.
describe('useLiveEvents reconnect keeps the feed (#1383)', () => {
  const log = (message: string) => ({ kind: 'log', message })

  function FeedProbe({ projectId, sessionId: sessionId }: { projectId: string | null; sessionId?: string | null }) {
    const { events } = useLiveEvents(projectId, sessionId)
    return <span data-testid="feed">{events.map(e => (e.kind === 'log' ? e.message : e.kind)).join(',')}</span>
  }
  const feed = () => screen.getByTestId('feed').textContent

  test('the first subscribe shows nothing of the replay until it is all in: never its first turn as if it were going on', async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    render(<FeedProbe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    // The first turn, then the rest of a long replay that takes seconds to come.
    act(() => ['first-turn', 'its-steps'].forEach(m => ch.push(log(m))))
    await new Promise(resolve => setTimeout(resolve, 1500))
    expect(feed()).toBe('')
    act(() => ['my-later-message', 'now'].forEach(m => ch.push(log(m))))
    expect(feed()).toBe('')
    // Swapped in whole on the marker, which is swallowed; what comes after streams in.
    act(() => ch.push({ kind: 'stream-sync' }))
    expect(feed()).toBe('first-turn,its-steps,my-later-message,now')
    ch.push(log('b'))
    await waitFor(() => expect(feed()).toBe('first-turn,its-steps,my-later-message,now,b'))
  })

  test('a reconnect never shows less than it already showed: the replay swaps in atomically', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    render(<FeedProbe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push({ kind: 'stream-sync' })
    first.push(log('b'))
    await waitFor(() => expect(feed()).toBe('a,b'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
    // The replay is streaming again — but the populated feed stays put until the marker.
    second.push(log('a'))
    second.push(log('b'))
    expect(feed()).toBe('a,b')
    second.push(log('c'))
    second.push({ kind: 'stream-sync' })
    // The swap is atomic: the whole replayed log at once, never a shorter prefix.
    await waitFor(() => expect(feed()).toBe('a,b,c'))
    second.push(log('d'))
    await waitFor(() => expect(feed()).toBe('a,b,c,d'))
  })

  test('a replay slower than any wait swaps only at its marker: the lines written while the stream was down never come in one by one, as if written now', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    render(<FeedProbe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
    // The replay holds what is on screen and more, and its rest is slow to come.
    act(() => ['a', 'b'].forEach(m => second.push(log(m))))
    await new Promise(resolve => setTimeout(resolve, 1700))
    expect(feed()).toBe('a')
    act(() => second.push(log('c')))
    await new Promise(resolve => setTimeout(resolve, 1700))
    expect(feed()).toBe('a')
    act(() => second.push({ kind: 'stream-sync' }))
    expect(feed()).toBe('a,b,c')
  }, 10_000)

  test('a reconnect that brings nothing for a while keeps the feed: an agent being continued has no diary to replay for a moment', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    render(<FeedProbe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push(log('b'))
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,b'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
    // Two seconds with nothing replayed: the feed is not emptied.
    await new Promise(resolve => setTimeout(resolve, 2000))
    expect(feed()).toBe('a,b')
    // The replay comes late, then the marker: swapped in whole.
    second.push(log('a'))
    second.push(log('b'))
    second.push(log('c'))
    expect(feed()).toBe('a,b')
    second.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,b,c'))
  }, 10_000)

  test('a reconnect that dies mid-replay drops the partial buffer rather than swapping it in', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    const third = fakeChannel()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel).mockResolvedValue(third.channel)
    render(<FeedProbe projectId="p1" sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push(log('b'))
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,b'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
    second.push(log('a')) // replay cut short
    second.dropWith(new Error('gone again'))
    // The populated feed survives both drops; the third attempt replays and syncs in full.
    expect(feed()).toBe('a,b')
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(3), { timeout: 4000 })
    third.push(log('a'))
    third.push(log('b'))
    third.push(log('c'))
    third.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,b,c'))
  })
})

// Switching between two sessions in the sidebar: the session gone back to shows the chat it last had at
// once, not nothing (which drew its first prompt alone, as a session just starting), and its replay swaps in whole.
describe('useLiveEvents going back to a session', () => {
  const log = (message: string) => ({ kind: 'log', message })

  function FeedProbe({ sessionId }: { sessionId: string }) {
    const { events, replayed } = useLiveEvents('p1', sessionId)
    return <span data-testid="feed">{`${events.map(e => (e.kind === 'log' ? e.message : e.kind)).join(',')} ${replayed ? 'replayed' : 'replaying'}`}</span>
  }
  const feed = () => screen.getByTestId('feed').textContent

  test('shows its last feed from the first frame, and swaps its replay in whole', async () => {
    const a = fakeChannel()
    const b = fakeChannel()
    const again = fakeChannel()
    openEvents.mockResolvedValueOnce(a.channel).mockResolvedValueOnce(b.channel).mockResolvedValue(again.channel)
    const { rerender } = render(<FeedProbe sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    a.push(log('a1'))
    a.push({ kind: 'stream-sync' })
    a.push(log('a2'))
    await waitFor(() => expect(feed()).toBe('a1,a2 replayed'))

    // Another session never seen here starts empty: none of session A's lines show as its own.
    rerender(<FeedProbe sessionId="session-b" />)
    expect(feed()).toBe(' replaying')
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2))
    b.push(log('b1'))
    b.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('b1 replayed'))

    rerender(<FeedProbe sessionId="session-a" />)
    expect(feed()).toBe('a1,a2 replaying')
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(3))
    again.push(log('a1'))
    expect(feed()).toBe('a1,a2 replaying')
    again.push(log('a2'))
    again.push(log('a3'))
    again.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a1,a2,a3 replayed'))
    again.push(log('a4'))
    await waitFor(() => expect(feed()).toBe('a1,a2,a3,a4 replayed'))
  })
})

// A session's page tells the lines the session had written when it was opened from the ones that come after:
// a continued session's leg before ended among the first.
describe('useLiveEvents replay', () => {
  const log = (message: string) => ({ kind: 'log', message })

  function ReplayProbe({ sessionId }: { sessionId: string }) {
    const { events, replayed } = useLiveEvents('p1', sessionId)
    return <span data-testid="replay">{`${events.length} ${replayed ? 'replayed' : 'replaying'}`}</span>
  }
  const replay = () => screen.getByTestId('replay').textContent

  test('is in once OpenAgent says so, and for another session not before its own', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    const { rerender } = render(<ReplayProbe sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(replay()).toBe('0 replaying')
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(replay()).toBe('1 replayed'))
    rerender(<ReplayProbe sessionId="session-b" />)
    expect(replay()).toBe('0 replaying')
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2))
    second.push(log('b'))
    second.push({ kind: 'stream-sync' })
    await waitFor(() => expect(replay()).toBe('1 replayed'))
  })

  test('is not in before OpenAgent says so, however late its replay comes', async () => {
    vi.useFakeTimers()
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    render(<ReplayProbe sessionId="session-a" />)
    await act(async () => {})
    act(() => void vi.advanceTimersByTime(3500))
    expect(replay()).toBe('0 replaying')
    act(() => ch.push(log('a')))
    expect(replay()).toBe('0 replaying')
    act(() => ch.push({ kind: 'stream-sync' }))
    expect(replay()).toBe('1 replayed')
  })
})

// The message the agent is writing streams in as the text so far, beside the feed and never in it.
describe('useLiveEvents message being written', () => {
  function Writing() {
    const { events, writing } = useLiveEvents('p1', 'session-a')
    return (
      <span>
        {events.length} events, writing: [{writing}]
      </span>
    )
  }
  const said = (text: string) => ({ kind: 'driver', event: { type: 'text', text } })

  test('shows the text so far, replaces it with the whole message, and ignores its pieces read a beat late', async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    render(<Writing />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    act(() => ch.push({ kind: 'stream-sync' }))
    ch.push({ kind: 'partial', text: 'Rivers car' })
    await waitFor(() => expect(screen.getByText('0 events, writing: [Rivers car]')).toBeTruthy())
    ch.push(said('Rivers carve valleys.'))
    await waitFor(() => expect(screen.getByText('1 events, writing: []')).toBeTruthy())
    // The live file read after the diary line, before the file was removed: not shown twice.
    ch.push({ kind: 'partial', text: 'Rivers carve valleys.' })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.getByText('1 events, writing: []')).toBeTruthy()
    ch.push({ kind: 'partial', text: '' })
    ch.push({ kind: 'partial', text: 'Next' })
    await waitFor(() => expect(screen.getByText('1 events, writing: [Next]')).toBeTruthy())
  })

  test("the block before stays shown while the next block's pieces come ahead of its whole line, and then those pieces show", async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    render(<Writing />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    act(() => ch.push({ kind: 'stream-sync' }))
    ch.push({ kind: 'partial', text: 'The first block.' })
    await waitFor(() => expect(screen.getByText('0 events, writing: [The first block.]')).toBeTruthy())
    ch.push({ kind: 'partial', text: 'Then a se' })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(screen.getByText('0 events, writing: [The first block.]')).toBeTruthy()
    ch.push(said('The first block.'))
    await waitFor(() => expect(screen.getByText('1 events, writing: [Then a se]')).toBeTruthy())
    ch.push(said('Then a second one.'))
    await waitFor(() => expect(screen.getByText('2 events, writing: []')).toBeTruthy())
  })

  test("a subagent's message leaves the one the agent is writing shown", async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    render(<Writing />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    act(() => ch.push({ kind: 'stream-sync' }))
    ch.push({ kind: 'partial', text: 'Half a' })
    await waitFor(() => expect(screen.getByText('0 events, writing: [Half a]')).toBeTruthy())
    ch.push({ kind: 'driver', event: { type: 'text', text: 'Counted 12 files.', subagent: 'toolu_1' } })
    await waitFor(() => expect(screen.getByText('1 events, writing: [Half a]')).toBeTruthy())
  })

  test('a session that ends writes nothing more', async () => {
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    render(<Writing />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    act(() => ch.push({ kind: 'stream-sync' }))
    ch.push({ kind: 'partial', text: 'Half a' })
    await waitFor(() => expect(screen.getByText('0 events, writing: [Half a]')).toBeTruthy())
    ch.push({ kind: 'end', ok: false, stopped: true })
    await waitFor(() => expect(screen.getByText('1 events, writing: []')).toBeTruthy())
  })

  test('the thought being written is apart from the message, and goes when the whole thought comes', async () => {
    function Thinking() {
      const { events, writing, thinking } = useLiveEvents('p1', 'session-a')
      return <span>{`${events.length} events, writing: [${writing}], thinking: [${thinking}]`}</span>
    }
    const ch = fakeChannel()
    openEvents.mockResolvedValue(ch.channel)
    render(<Thinking />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    act(() => ch.push({ kind: 'stream-sync' }))
    ch.push({ kind: 'driver', event: { type: 'thinking' } })
    ch.push({ kind: 'partial', text: 'I am checking the tools.', thought: true })
    await waitFor(() => expect(screen.getByText('1 events, writing: [], thinking: [I am checking the tools.]')).toBeTruthy())
    ch.push({ kind: 'driver', event: { type: 'thought', text: 'I am checking the tools. Then the docs.' } })
    await waitFor(() => expect(screen.getByText('2 events, writing: [], thinking: []')).toBeTruthy())
    // Thinking again, then writing its message: the message's pieces end the thought's.
    ch.push({ kind: 'partial', text: 'Now the docs.', thought: true })
    await waitFor(() => expect(screen.getByText('2 events, writing: [], thinking: [Now the docs.]')).toBeTruthy())
    ch.push({ kind: 'partial', text: 'Done' })
    await waitFor(() => expect(screen.getByText('2 events, writing: [Done], thinking: []')).toBeTruthy())
  })
})

// A stream holds one of the six connections a browser opens to the dashboard, shared by all its
// tabs: a tab out of sight holds none, and back in sight its feed opens again without blanking.
describe('useLiveEvents out of sight', () => {
  function FeedProbe({ sessionId }: { sessionId: string }) {
    const { events, lost } = useLiveEvents('p1', sessionId)
    return <span data-testid="feed">{`${events.map(e => (e.kind === 'log' ? e.message : e.kind)).join(',')} ${lost ? 'lost' : 'live'}`}</span>
  }
  const feed = () => screen.getByTestId('feed').textContent
  const log = (message: string) => ({ kind: 'log', message })
  let visibility: ReturnType<typeof vi.spyOn>
  const setHidden = (hidden: boolean) => {
    visibility.mockReturnValue(hidden ? 'hidden' : 'visible')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
  }
  const closable = () => {
    const made = fakeChannel()
    const close = vi.fn()
    return { ...made, close, channel: { ...made.channel, close } }
  }

  beforeEach(() => {
    visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  })
  afterEach(() => visibility.mockRestore())

  test('out of sight the stream is closed; back in sight it opens again and the replay swaps in whole', async () => {
    const first = closable()
    const second = closable()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel)
    render(<FeedProbe sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    act(() => {
      ;['a', 'b'].forEach(m => first.push(log(m)))
      first.push({ kind: 'stream-sync' })
    })
    expect(feed()).toBe('a,b live')

    setHidden(true)
    expect(first.close).toHaveBeenCalled()
    expect(feed()).toBe('a,b live')

    setHidden(false)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2))
    act(() => second.push(log('a')))
    expect(feed()).toBe('a,b live')
    act(() => {
      ;['b', 'c'].forEach(m => second.push(log(m)))
      second.push({ kind: 'stream-sync' })
    })
    expect(feed()).toBe('a,b,c live')
  })

  test('back in sight, a slow replay never empties the chat in view: what is on screen stays until the replay is all in, then is swapped once', async () => {
    const first = closable()
    const second = closable()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel)
    render(<FeedProbe sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    const history = Array.from({ length: 40 }, (_, at) => `e${at}`)
    act(() => {
      history.forEach(m => first.push(log(m)))
      first.push({ kind: 'stream-sync' })
    })
    const whole = `${history.join(',')} live`
    expect(feed()).toBe(whole)
    setHidden(true)
    setHidden(false)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2))
    // The replay is slow: a few events at first, and more later, never what was shown.
    act(() => history.slice(0, 4).forEach(m => second.push(log(m))))
    await new Promise(resolve => setTimeout(resolve, 1700))
    expect(feed()).toBe(whole)
    act(() => history.slice(4, 30).forEach(m => second.push(log(m))))
    await new Promise(resolve => setTimeout(resolve, 1600))
    expect(feed()).toBe(whole)
    // All in: swapped in whole, once.
    act(() => {
      ;[...history.slice(30), 'new'].forEach(m => second.push(log(m)))
      second.push({ kind: 'stream-sync' })
    })
    expect(feed()).toBe(`${[...history, 'new'].join(',')} live`)
  }, 10_000)

  // A working session's tab, left in the background for ten minutes: back in sight, the replay
  // brings what the page showed and then everything the agent did meanwhile. Swapped in once it
  // held as many lines as the page, the rest was drawn line by line as it arrived, as if the agent
  // were writing it now.
  test('back in sight after the agent went on working, what it wrote meanwhile comes in whole when the replay is all in, however slow: never line by line, as if written now', async () => {
    const first = closable()
    const second = closable()
    openEvents.mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel)
    render(<FeedProbe sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    const history = Array.from({ length: 40 }, (_, at) => `e${at}`)
    act(() => {
      history.forEach(m => first.push(log(m)))
      first.push({ kind: 'stream-sync' })
    })
    const whole = `${history.join(',')} live`
    setHidden(true)
    setHidden(false)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(2))
    // The replay has what the page shows, and what was written meanwhile is still coming.
    act(() => history.forEach(m => second.push(log(m))))
    await new Promise(resolve => setTimeout(resolve, 1700))
    expect(feed()).toBe(whole)
    for (const written of ['meanwhile-1', 'meanwhile-2', 'meanwhile-3']) {
      act(() => second.push(log(written)))
      expect(feed()).toBe(whole)
      await new Promise(resolve => setTimeout(resolve, 600))
    }
    act(() => second.push({ kind: 'stream-sync' }))
    expect(feed()).toBe(`${[...history, 'meanwhile-1', 'meanwhile-2', 'meanwhile-3'].join(',')} live`)
    // What the agent writes from here on is drawn as it comes.
    act(() => second.push(log('now')))
    expect(feed()).toBe(`${[...history, 'meanwhile-1', 'meanwhile-2', 'meanwhile-3', 'now'].join(',')} live`)
  }, 10_000)

  test('back in sight, its stream is asked for before the polls of the page read again: it never waits behind them', async () => {
    const { usePolled } = await import('../../../../ui/dashboard/lib/use-async.js')
    const asked: string[] = []
    openEvents.mockImplementation(async () => {
      asked.push('stream')
      return closable().channel
    })
    const load = vi.fn(async () => void asked.push('poll'))
    function Both() {
      usePolled(load, undefined, 60_000, [])
      return <FeedProbe sessionId="session-a" />
    }
    render(<Both />)
    await waitFor(() => expect(asked).toEqual(expect.arrayContaining(['stream', 'poll'])))
    setHidden(true)
    asked.length = 0
    setHidden(false)
    await waitFor(() => expect(asked).toHaveLength(2))
    expect(asked).toEqual(['stream', 'poll'])
  })

  test('a tab out of sight from the start opens its stream only once in sight', async () => {
    visibility.mockReturnValue('hidden')
    openEvents.mockResolvedValue(closable().channel)
    render(<FeedProbe sessionId="session-a" />)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(openEvents).not.toHaveBeenCalled()
    setHidden(false)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
  })

  test('a stream that opens after the tab went out of sight is closed at once, and its end retries nothing', async () => {
    const late = closable()
    let open: (channel: unknown) => void = () => {}
    openEvents.mockReturnValueOnce(new Promise(resolve => (open = resolve)))
    render(<FeedProbe sessionId="session-a" />)
    await waitFor(() => expect(openEvents).toHaveBeenCalledTimes(1))
    setHidden(true)
    await act(async () => open(late.channel))
    expect(late.close).toHaveBeenCalled()
    act(() => late.dropWith(new Error('aborted')))
    await new Promise(resolve => setTimeout(resolve, 1200))
    expect(openEvents).toHaveBeenCalledTimes(1)
    expect(feed()).toBe(' live')
  })
})
