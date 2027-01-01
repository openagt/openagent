import { afterEach, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost, ShellProjectsContext } from '@openagt/ui/module/testing'
import type { LeftSession } from '../src/engine/left-running.js'
import { LeftPart, LeftRunningCard } from './LeftRunning.js'
import { isOld, keptSessions, openAddress, OLD_MS, shortCommand } from './left-running.js'

// What sessions left running on this computer (#2608): a session's Activity part, the Overview's
// card with what an agent waits on in the background too, and their Open and Stop.

const ENDED = '2026-12-08T10-00-00-000Z'
const WORKING = '2026-12-10T17-54-42-193Z'
const now = Date.now()
const ago = (ms: number) => new Date(now - ms).toISOString()

const SERVER = { pid: 500, startTicks: 5000, startedAt: ago(3 * 3_600_000), command: 'python3 -m http.server 8765', cwd: '/work/shop', ports: [{ address: '0.0.0.0', port: 8765 }], ownNetwork: false, under: 0 }
const OLD_SLEEP = { pid: 600, startTicks: 6000, startedAt: ago(2 * OLD_MS), command: 'sleep 99999', ports: [], ownNetwork: false, under: 0 }

const SESSIONS: LeftSession[] = [
  { sessionId: WORKING, projectId: 'shop', title: 'Test PR adding dated line', status: 'running', processes: [], waiting: [{ id: 'b1', description: 'Retry the PR', command: 'sleep 2400; github open', since: ago(40 * 60_000) }] },
  { sessionId: ENDED, projectId: 'shop', title: 'Show the mock', status: 'done', endedAt: ago(3 * 3_600_000), processes: [SERVER, OLD_SLEEP], waiting: [] },
  { sessionId: '2026-12-01T00-00-00-000Z', title: 'Elsewhere', projectId: 'site', status: 'done', processes: [{ ...OLD_SLEEP, pid: 700 }], waiting: [] },
]

function hostWith(sessions: LeftSession[]) {
  const stops: object[] = []
  const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'leftRunning') {
      const only = (input as { sessionId?: string }).sessionId
      return { ok: true, output: { sessions: sessions.filter(session => only === undefined || session.sessionId === only), unread: [] } }
    }
    if (name === 'stopLeftRunning') {
      stops.push(input)
      return { ok: true, output: { ok: true, stopped: 1 } }
    }
    return { ok: false, error: `no ${name}` }
  })
  return { host: fakeHost('@openagt/sessions', { callComputer }), stops, callComputer }
}

afterEach(() => {
  cleanup()
  forgetRemembered()
})

test('a port opens on the name the dashboard is reached at, unless it is in a network of its own or on the loopback the browser is not on', () => {
  const tailnet = { protocol: 'https:', hostname: 'box.tail.ts.net' }
  expect(openAddress(SERVER, tailnet)).toBe('http://box.tail.ts.net:8765/')
  expect(openAddress({ ...SERVER, ownNetwork: true }, tailnet)).toBeUndefined()
  expect(openAddress({ ports: [{ address: '127.0.0.1', port: 3000 }], ownNetwork: false }, tailnet)).toBeUndefined()
  expect(openAddress({ ports: [{ address: '127.0.0.1', port: 3000 }], ownNetwork: false }, { protocol: 'http:', hostname: 'localhost' })).toBe('http://localhost:3000/')
  expect(openAddress({ ports: [], ownNetwork: false }, tailnet)).toBeUndefined()
})

test('a command is said short: its leading programs without their folders, a shell running a script left out, on one line', () => {
  expect(shortCommand('/bin/bash /usr/local/bin/netns-run python3 -m http.server 8765 --directory /work/mock')).toBe('netns-run python3 -m http.server 8765 --directory /work/mock')
  expect(shortCommand('/bin/bash -c sleep 9')).toBe('bash -c sleep 9')
  expect(shortCommand("/opt/node/bin/node -e \nconst a = 1\n  run(a)")).toBe('node -e const a = 1 run(a)')
  expect(shortCommand('sleep 2400; github open')).toBe('sleep 2400; github open')
})

test('something left is old a day after it started, or a day after its session ended', () => {
  expect(isOld({}, ago(3_600_000), now)).toBe(false)
  expect(isOld({}, ago(OLD_MS + 1), now)).toBe(true)
  expect(isOld({ endedAt: ago(OLD_MS + 1) }, ago(60_000), now)).toBe(true)
})

test("a session's part lists what it left running, each with its port, Open and Stop; Stop names the process by its pid and start", async () => {
  const { host, stops } = hostWith(SESSIONS)
  renderWithHost(<LeftPart projectId="shop" sessionId={ENDED} working={false} />, host)
  const part = await screen.findByRole('region', { name: 'Left running' })
  expect(within(part).getByText('python3 -m http.server 8765')).toBeTruthy()
  expect(within(part).getByText('port 8765')).toBeTruthy()
  expect(within(part).getByRole('link', { name: 'Open' }).getAttribute('href')).toBe(`http://${location.hostname}:8765/`)
  fireEvent.click(within(part).getByRole('button', { name: 'Stop python3 -m http.server 8765' }))
  await waitFor(() => expect(stops).toEqual([{ sessionId: ENDED, pid: 500, startTicks: 5000 }]))
})

test('a Stop that is refused says so beside it, not by its colour alone', async () => {
  const { host, callComputer } = hostWith(SESSIONS)
  const answers = callComputer.getMockImplementation()!
  callComputer.mockImplementation(async (name, input) => (name === 'stopLeftRunning' ? { ok: true, output: { ok: false, error: 'operation not permitted' } } : answers(name, input)))
  renderWithHost(<LeftPart projectId="shop" sessionId={ENDED} working={false} />, host)
  fireEvent.click(await screen.findByRole('button', { name: 'Stop python3 -m http.server 8765' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Not stopped')
  expect(screen.getByRole('button', { name: 'Could not stop python3 -m http.server 8765: operation not permitted' })).toBeTruthy()
})

test("a process's hover is a card beside its row, not the browser's tooltip: its whole command, then when it started, its folder and its port", async () => {
  const { host } = hostWith(SESSIONS)
  renderWithHost(<LeftPart projectId="shop" sessionId={ENDED} working={false} />, host)
  const part = await screen.findByRole('region', { name: 'Left running' })
  const row = within(part).getByText('python3 -m http.server 8765').closest('div')!
  expect(part.querySelector('[title]')).toBeNull()
  // The row hears the pointer once its effects ran, which may be after it is found.
  await act(async () => {})
  fireEvent.mouseEnter(row)
  fireEvent.mouseMove(row)
  const card = await screen.findByText('/work/shop')
  const details = card.closest('dl')!
  expect([...details.querySelectorAll('dt')].map(term => term.textContent)).toEqual(['Started', 'Folder', 'Port'])
  expect(within(details).getByText('8765')).toBeTruthy()
})

test('a session that left nothing running shows no part', async () => {
  const { host, callComputer } = hostWith(SESSIONS)
  const { container } = renderWithHost(<LeftPart projectId="shop" sessionId={WORKING} working />, host)
  await waitFor(() => expect(callComputer).toHaveBeenCalled())
  expect(container.textContent).toBe('')
})

test("the Overview's card lists every session's, the work an agent waits on in the background too; an old one is marked, each row opens its session", async () => {
  const { host } = hostWith(SESSIONS)
  renderWithHost(
    <ShellProjectsContext.Provider value={[{ id: 'shop', name: 'shop', path: '/work/shop', addedAt: ago(0) }, { id: 'site', name: 'site', path: '/work/site', addedAt: ago(0) }]}>
      <LeftRunningCard projects={[{ id: 'shop', name: 'shop' }, { id: 'site', name: 'site' }]} />
    </ShellProjectsContext.Provider>,
    host,
  )
  const retry = (await screen.findByText('sleep 2400; github open')).closest('li')!
  expect(within(retry).getByText('its agent waits on it')).toBeTruthy()
  expect(within(retry).getByText('Test PR adding dated line')).toBeTruthy()
  expect(within(retry).getByRole('button', { name: 'Stop Retry the PR' })).toBeTruthy()
  const server = screen.getByText('python3 -m http.server 8765').closest('li')!
  expect(within(server).queryByText('old')).toBeNull()
  expect(within(server).getByRole('link', { name: /python3/ }).getAttribute('href')).toBe(`/shop/${ENDED}`)
  const sleep = screen.getAllByText('sleep 99999')[0]!.closest('li')!
  expect(within(sleep).getByText('old')).toBeTruthy()
  expect(screen.getByRole('heading', { name: /Left running/ }).textContent).toContain('4')
})

test("with a project picked, the card shows that project's sessions alone; with nothing left, nothing", async () => {
  const projects = [{ id: 'shop', name: 'shop', path: '/work/shop', addedAt: ago(0) }, { id: 'site', name: 'site', path: '/work/site', addedAt: ago(0) }]
  const { host } = hostWith(SESSIONS)
  renderWithHost(
    <ShellProjectsContext.Provider value={projects}>
      <LeftRunningCard projects={[{ id: 'site', name: 'site' }]} />
    </ShellProjectsContext.Provider>,
    host,
  )
  await screen.findByText('Elsewhere')
  expect(screen.queryByText('Show the mock')).toBeNull()
  cleanup()
  const empty = hostWith([])
  const { container } = renderWithHost(<LeftRunningCard projects={[]} />, empty.host)
  await waitFor(() => expect(empty.callComputer).toHaveBeenCalled())
  expect(container.textContent).toBe('')
})

test('what was shown stays while a read cannot read its session; it goes once a read says so', () => {
  const [working, ended] = [SESSIONS[0]!, SESSIONS[1]!]
  const shown = [working, ended]
  // The ended session's record being written: unread this time, kept as it was shown.
  expect(keptSessions(shown, { sessions: [working], unread: [ENDED] })).toEqual([working, ended])
  // Read, and nothing left of it; or nothing of it runs any more: gone.
  expect(keptSessions(shown, { sessions: [working], unread: [] })).toEqual([working])
  // A session never shown is not made up from an unread one.
  expect(keptSessions([], { sessions: [], unread: [ENDED] })).toEqual([])
  // A read that has the session again says how it stands now.
  const stopped = { ...ended, processes: [SERVER] }
  expect(keptSessions(shown, { sessions: [working, stopped], unread: [] })).toEqual([working, stopped])
})

test('the card does not flicker: a read that fails, or cannot read a session for a moment, keeps its rows; a read that has it gone takes them away', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    const answers: (ModuleCallResult | 'fail')[] = [
      { ok: true, output: { sessions: [SESSIONS[1]!], unread: [] } },
      'fail',
      { ok: true, output: { sessions: [], unread: [ENDED] } },
      { ok: true, output: { sessions: [], unread: [] } },
    ]
    let at = 0
    const callComputer = vi.fn(async (): Promise<ModuleCallResult> => {
      const answer = answers[Math.min(at++, answers.length - 1)]!
      if (answer === 'fail') throw new Error('OpenAgent is restarting')
      return answer
    })
    renderWithHost(<LeftRunningCard projects={[]} />, fakeHost('@openagt/sessions', { callComputer }))
    await screen.findByText('python3 -m http.server 8765')
    for (const read of [2, 3]) {
      await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)))
      await waitFor(() => expect(callComputer).toHaveBeenCalledTimes(read))
      expect(screen.getByText('python3 -m http.server 8765')).toBeTruthy()
    }
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)))
    await waitFor(() => expect(screen.queryByText('python3 -m http.server 8765')).toBeNull())
  } finally {
    vi.useRealTimers()
  }
})
