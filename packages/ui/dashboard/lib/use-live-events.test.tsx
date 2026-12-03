import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'

// Record what the feed subscribes to. The channel never sends; we only care about addressing.
const onEvents = vi.hoisted(() => vi.fn())
vi.mock('../rpc/events.js', () => ({ onEvents }))

const { useLiveEvents } = await import('./use-live-events.js')

afterEach(() => {
  cleanup()
  onEvents.mockReset()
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

function Probe({ projectId, agentId: agentId }: { projectId: string | null; agentId?: string | null }) {
  const { lost } = useLiveEvents(projectId, agentId)
  return <span>{lost ? 'lost' : 'live'}</span>
}

// #770: right after Start, the agent's row does not exist yet. The feed used to subscribe with no run
// id in that window, which resolves server-side to the project root — so a newly started agent showed
// the PREVIOUS agent's log for a beat before correcting itself. The shell passes the id it got back
// from Start, so there is no window where the feed is pointed at the wrong log.
describe('useLiveEvents addressing (#770)', () => {
  test('subscribes to the run it was given', async () => {
    onEvents.mockResolvedValue(fakeChannel().channel)
    render(<Probe projectId="p1" agentId="2026-07-19T13-00-00-000Z" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledWith('p1', '2026-07-19T13-00-00-000Z'))
  })

  test('resubscribes when the selected run changes, so two runs never share a feed', async () => {
    onEvents.mockResolvedValue(fakeChannel().channel)
    const { rerender } = render(<Probe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledWith('p1', 'run-a'))
    rerender(<Probe projectId="p1" agentId="run-b" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledWith('p1', 'run-b'))
  })

  test('no run id subscribes to nothing: the daemon streams no run for none', () => {
    render(<Probe projectId="p1" />)
    expect(onEvents).not.toHaveBeenCalled()
  })
})

// #948: a dead stream used to be silent — events just stopped. An errored close must flip `lost`
// and retry; a clean close is the server being done on purpose (an unknown project) and
// must do neither.
describe('useLiveEvents stream loss (#948)', () => {
  test('an errored close reports the stream lost and resubscribes', async () => {
    const first = fakeChannel()
    onEvents.mockResolvedValue(first.channel)
    render(<Probe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(screen.getByText('lost')).toBeTruthy())
    // The retry resubscribes on its own and recovers.
    await waitFor(() => expect(onEvents.mock.calls.length).toBeGreaterThan(1), { timeout: 3000 })
    await waitFor(() => expect(screen.getByText('live')).toBeTruthy(), { timeout: 3000 })
  })

  test('a clean close neither alarms nor retries', async () => {
    const first = fakeChannel()
    onEvents.mockResolvedValue(first.channel)
    render(<Probe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    first.dropWith()
    // Give a would-be retry room to fire, then assert it did not.
    await new Promise(resolve => setTimeout(resolve, 1200))
    expect(onEvents).toHaveBeenCalledTimes(1)
    expect(screen.getByText('live')).toBeTruthy()
  })

  test('a failed subscribe reports the stream lost and keeps trying', async () => {
    onEvents.mockRejectedValueOnce(new Error('daemon down')).mockResolvedValue(fakeChannel().channel)
    render(<Probe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(screen.getByText('lost')).toBeTruthy())
    await waitFor(() => expect(screen.getByText('live')).toBeTruthy(), { timeout: 3000 })
  })
})

// A resumed session (#762) appends a second `session` boundary to the SAME journal. An agent's own
// tail (#749) holds nothing but that agent, so its feed must keep everything — slicing at the last
// `session` hid the whole pre-resume transcript for as long as the agent was live.
describe('useLiveEvents run scoping', () => {
  const log = (message: string) => ({ kind: 'log', message })

  function FeedProbe({ projectId, agentId: agentId }: { projectId: string | null; agentId?: string | null }) {
    const { events } = useLiveEvents(projectId, agentId)
    return <span data-testid="feed">{events.map(e => (e.kind === 'log' ? e.message : e.kind)).join(',')}</span>
  }
  const feed = () => screen.getByTestId('feed').textContent

  test("a run's own feed keeps the transcript from before a resume's session boundary", async () => {
    const ch = fakeChannel()
    onEvents.mockResolvedValue(ch.channel)
    render(<FeedProbe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    ch.push(log('a'))
    ch.push({ kind: 'session' })
    ch.push(log('b'))
    ch.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,session,b'))
  })
})

// #1383: every subscribe replays the whole log before following live. Blanking the feed while
// that replay re-streamed was the mid-run flicker — the lost banner cleared on resubscribe, then
// the feed sat empty until the replay caught up. A reconnect now buffers the replay and swaps
// atomically on the server's stream-sync marker (or a grace deadline when the marker is slow).
describe('useLiveEvents reconnect keeps the feed (#1383)', () => {
  const log = (message: string) => ({ kind: 'log', message })

  function FeedProbe({ projectId, agentId: agentId }: { projectId: string | null; agentId?: string | null }) {
    const { events } = useLiveEvents(projectId, agentId)
    return <span data-testid="feed">{events.map(e => (e.kind === 'log' ? e.message : e.kind)).join(',')}</span>
  }
  const feed = () => screen.getByTestId('feed').textContent

  test('the first subscribe shows nothing of the replay until it is all in: never its first turn as if it were going on', async () => {
    const ch = fakeChannel()
    onEvents.mockResolvedValue(ch.channel)
    render(<FeedProbe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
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
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    render(<FeedProbe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push({ kind: 'stream-sync' })
    first.push(log('b'))
    await waitFor(() => expect(feed()).toBe('a,b'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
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

  test('a replay whose marker is slow still swaps at the grace deadline', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    render(<FeedProbe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
    second.push(log('a'))
    second.push(log('b'))
    expect(feed()).toBe('a')
    // No stream-sync ever arrives: the deadline swap keeps the feed from freezing.
    await waitFor(() => expect(feed()).toBe('a,b'), { timeout: 3000 })
  })

  test('a reconnect that brings nothing by the deadline keeps the feed: an agent being continued has no diary to replay for a moment', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    render(<FeedProbe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push(log('b'))
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,b'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
    // Past the deadline with nothing replayed: the feed is not emptied.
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

  test('a late replay whose marker is slow swaps a deadline after its first event', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    render(<FeedProbe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
    await new Promise(resolve => setTimeout(resolve, 2000))
    second.push(log('a'))
    second.push(log('b'))
    expect(feed()).toBe('a')
    await waitFor(() => expect(feed()).toBe('a,b'), { timeout: 3000 })
  }, 10_000)

  test('a reconnect that dies mid-replay drops the partial buffer rather than swapping it in', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    const third = fakeChannel()
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel).mockResolvedValue(third.channel)
    render(<FeedProbe projectId="p1" agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    first.push(log('b'))
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,b'))

    first.dropWith(new Error('connection reset'))
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2), { timeout: 3000 })
    second.push(log('a')) // replay cut short
    second.dropWith(new Error('gone again'))
    // The populated feed survives both drops; the third attempt replays and syncs in full.
    expect(feed()).toBe('a,b')
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(3), { timeout: 4000 })
    third.push(log('a'))
    third.push(log('b'))
    third.push(log('c'))
    third.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('a,b,c'))
  })
})

// Switching between two runs in the sidebar: the run gone back to shows the chat it last had at
// once, not nothing (which drew its first prompt alone, as a run just starting), and its replay swaps in whole.
describe('useLiveEvents going back to a run', () => {
  const log = (message: string) => ({ kind: 'log', message })

  function FeedProbe({ agentId }: { agentId: string }) {
    const { events, replayed } = useLiveEvents('p1', agentId)
    return <span data-testid="feed">{`${events.map(e => (e.kind === 'log' ? e.message : e.kind)).join(',')} ${replayed ? 'replayed' : 'replaying'}`}</span>
  }
  const feed = () => screen.getByTestId('feed').textContent

  test('shows its last feed from the first frame, and swaps its replay in whole', async () => {
    const a = fakeChannel()
    const b = fakeChannel()
    const again = fakeChannel()
    onEvents.mockResolvedValueOnce(a.channel).mockResolvedValueOnce(b.channel).mockResolvedValue(again.channel)
    const { rerender } = render(<FeedProbe agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    a.push(log('a1'))
    a.push({ kind: 'stream-sync' })
    a.push(log('a2'))
    await waitFor(() => expect(feed()).toBe('a1,a2 replayed'))

    // Another run never seen here starts empty: none of run A's lines show as its own.
    rerender(<FeedProbe agentId="run-b" />)
    expect(feed()).toBe(' replaying')
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2))
    b.push(log('b1'))
    b.push({ kind: 'stream-sync' })
    await waitFor(() => expect(feed()).toBe('b1 replayed'))

    rerender(<FeedProbe agentId="run-a" />)
    expect(feed()).toBe('a1,a2 replaying')
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(3))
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

// A run's page tells the lines the run had written when it was opened from the ones that come after:
// a continued run's leg before ended among the first.
describe('useLiveEvents replay', () => {
  const log = (message: string) => ({ kind: 'log', message })

  function ReplayProbe({ agentId }: { agentId: string }) {
    const { events, replayed } = useLiveEvents('p1', agentId)
    return <span data-testid="replay">{`${events.length} ${replayed ? 'replayed' : 'replaying'}`}</span>
  }
  const replay = () => screen.getByTestId('replay').textContent

  test('is in once the daemon says so, and for another run not before its own', async () => {
    const first = fakeChannel()
    const second = fakeChannel()
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValue(second.channel)
    const { rerender } = render(<ReplayProbe agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    first.push(log('a'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(replay()).toBe('0 replaying')
    first.push({ kind: 'stream-sync' })
    await waitFor(() => expect(replay()).toBe('1 replayed'))
    rerender(<ReplayProbe agentId="run-b" />)
    expect(replay()).toBe('0 replaying')
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2))
    second.push(log('b'))
    second.push({ kind: 'stream-sync' })
    await waitFor(() => expect(replay()).toBe('1 replayed'))
  })

  test('is not in before the daemon says so, however late its replay comes', async () => {
    vi.useFakeTimers()
    const ch = fakeChannel()
    onEvents.mockResolvedValue(ch.channel)
    render(<ReplayProbe agentId="run-a" />)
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
    const { events, writing } = useLiveEvents('p1', 'run-a')
    return (
      <span>
        {events.length} events, writing: [{writing}]
      </span>
    )
  }
  const said = (text: string) => ({ kind: 'driver', event: { type: 'text', text } })

  test('shows the text so far, replaces it with the whole message, and ignores its pieces read a beat late', async () => {
    const ch = fakeChannel()
    onEvents.mockResolvedValue(ch.channel)
    render(<Writing />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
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
    onEvents.mockResolvedValue(ch.channel)
    render(<Writing />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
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

  test('a run that ends writes nothing more', async () => {
    const ch = fakeChannel()
    onEvents.mockResolvedValue(ch.channel)
    render(<Writing />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    act(() => ch.push({ kind: 'stream-sync' }))
    ch.push({ kind: 'partial', text: 'Half a' })
    await waitFor(() => expect(screen.getByText('0 events, writing: [Half a]')).toBeTruthy())
    ch.push({ kind: 'end', ok: false, stopped: true })
    await waitFor(() => expect(screen.getByText('1 events, writing: []')).toBeTruthy())
  })
})

// A stream holds one of the six connections a browser opens to the dashboard, shared by all its
// tabs: a tab out of sight holds none, and back in sight its feed opens again without blanking.
describe('useLiveEvents out of sight', () => {
  function FeedProbe({ agentId }: { agentId: string }) {
    const { events, lost } = useLiveEvents('p1', agentId)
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
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel)
    render(<FeedProbe agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    act(() => {
      ;['a', 'b'].forEach(m => first.push(log(m)))
      first.push({ kind: 'stream-sync' })
    })
    expect(feed()).toBe('a,b live')

    setHidden(true)
    expect(first.close).toHaveBeenCalled()
    expect(feed()).toBe('a,b live')

    setHidden(false)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2))
    act(() => second.push(log('a')))
    expect(feed()).toBe('a,b live')
    act(() => {
      ;['b', 'c'].forEach(m => second.push(log(m)))
      second.push({ kind: 'stream-sync' })
    })
    expect(feed()).toBe('a,b,c live')
  })

  test('back in sight, a replay slower than the deadline never empties the chat in view: what is on screen stays until the replay has caught up, then is swapped once', async () => {
    const first = closable()
    const second = closable()
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel)
    render(<FeedProbe agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    const history = Array.from({ length: 40 }, (_, at) => `e${at}`)
    act(() => {
      history.forEach(m => first.push(log(m)))
      first.push({ kind: 'stream-sync' })
    })
    const whole = `${history.join(',')} live`
    expect(feed()).toBe(whole)
    setHidden(true)
    setHidden(false)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2))
    // The replay is slow: a few events by the deadline, and more after it, never what was shown.
    act(() => history.slice(0, 4).forEach(m => second.push(log(m))))
    await new Promise(resolve => setTimeout(resolve, 1700))
    expect(feed()).toBe(whole)
    act(() => history.slice(4, 30).forEach(m => second.push(log(m))))
    await new Promise(resolve => setTimeout(resolve, 1600))
    expect(feed()).toBe(whole)
    // Caught up, and past it: swapped in whole, once.
    act(() => [...history.slice(30), 'new'].forEach(m => second.push(log(m))))
    await waitFor(() => expect(feed()).toBe(`${[...history, 'new'].join(',')} live`), { timeout: 3000 })
  }, 10_000)

  test('back in sight after a long absence, a replay that begins only after the deadline and comes in pieces never cuts the chat in view: it swaps once it holds what is on screen', async () => {
    const first = closable()
    const second = closable()
    onEvents.mockResolvedValueOnce(first.channel).mockResolvedValueOnce(second.channel)
    render(<FeedProbe agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    const history = Array.from({ length: 40 }, (_, at) => `e${at}`)
    act(() => {
      history.forEach(m => first.push(log(m)))
      first.push({ kind: 'stream-sync' })
    })
    const whole = `${history.join(',')} live`
    setHidden(true)
    setHidden(false)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(2))
    // Nothing by the deadline: the stream waits behind the reads of a tab back in sight.
    await new Promise(resolve => setTimeout(resolve, 1700))
    expect(feed()).toBe(whole)
    // Then the replay's first piece, and nothing more for longer than a deadline.
    act(() => history.slice(0, 5).forEach(m => second.push(log(m))))
    await new Promise(resolve => setTimeout(resolve, 1700))
    expect(feed()).toBe(whole)
    act(() => [...history.slice(5), 'new'].forEach(m => second.push(log(m))))
    await waitFor(() => expect(feed()).toBe(`${[...history, 'new'].join(',')} live`), { timeout: 3000 })
  }, 10_000)

  test('back in sight, its stream is asked for before the polls of the page read again: it never waits behind them', async () => {
    const { usePolled } = await import('./use-async.js')
    const asked: string[] = []
    onEvents.mockImplementation(async () => {
      asked.push('stream')
      return closable().channel
    })
    const load = vi.fn(async () => void asked.push('poll'))
    function Both() {
      usePolled(load, undefined, 60_000, [])
      return <FeedProbe agentId="run-a" />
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
    onEvents.mockResolvedValue(closable().channel)
    render(<FeedProbe agentId="run-a" />)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(onEvents).not.toHaveBeenCalled()
    setHidden(false)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
  })

  test('a stream that opens after the tab went out of sight is closed at once, and its end retries nothing', async () => {
    const late = closable()
    let open: (channel: unknown) => void = () => {}
    onEvents.mockReturnValueOnce(new Promise(resolve => (open = resolve)))
    render(<FeedProbe agentId="run-a" />)
    await waitFor(() => expect(onEvents).toHaveBeenCalledTimes(1))
    setHidden(true)
    await act(async () => open(late.channel))
    expect(late.close).toHaveBeenCalled()
    act(() => late.dropWith(new Error('aborted')))
    await new Promise(resolve => setTimeout(resolve, 1200))
    expect(onEvents).toHaveBeenCalledTimes(1)
    expect(feed()).toBe(' live')
  })
})
