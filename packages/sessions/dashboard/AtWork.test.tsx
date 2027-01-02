import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { forgetRemembered } from '@openagt/ui/module'
import { fakeHost, renderWithHost, SessionsContext } from '@openagt/ui/module/testing'
import { SAMPLE_CALLS } from './test-utils.js'
import type { ActiveSession } from './use-at-work.js'

const atWork = vi.hoisted(() => vi.fn(async (): Promise<unknown> => []))
vi.mock('./parts/server.js', () => ({ projectSessions: { doing: async () => ({}) }, sessionsServer: { naming: async () => true, agents: async () => [], atWork } }))
const { AtWork, AtWorkPanel } = await import('./AtWork.js')

// The Overview's At work card (#1139), which replaced Working now — since trimmed to the sessions
// working right now, the finished ones being the sidebar session list's job.
//
// What these pin is the click: #1189 made an Overview row open the session it names instead of
// dropping the reader on the project launcher, and the tests that held that line went with
// WorkingNow.tsx when #1190 deleted it.

afterEach(() => {
  cleanup()
  forgetRemembered()
})

const host = fakeHost('@openagt/sessions', { sessionHref: (projectId, sessionId) => `/${projectId}/${sessionId}` })
const render = (ui: Parameters<typeof renderWithHost>[0]) => renderWithHost(ui, host)

const active = (sessionId: string, over: Partial<ActiveSession> = {}): ActiveSession => ({
  projectId: 'p1',
  projectName: 'gemstack',
  sessionId: sessionId,
  status: 'running',
  startedAt: '2026-07-25T09:00:00.000Z',
  updatedAt: '2026-07-25T10:00:00.000Z',
  intent: `working on ${sessionId}`,
  ...over,
})

describe('At work (#1139)', () => {
  test('lists the working sessions under the "currently working" description, with no Current/Recent split', () => {
    render(<AtWorkPanel state="fresh" working={[active('r1')]} namesSessions />)
    expect(screen.getByText('Agents currently working')).toBeTruthy()
    expect(screen.getByText('working on r1')).toBeTruthy()
    // The columns are gone: no "Current" eyebrow, and no "Recent" list — the sidebar's session
    // list already carries the finished sessions.
    expect(screen.queryByText('Current')).toBeNull()
    expect(screen.queryByText('Recent')).toBeNull()
  })

  test('clicking a working agent opens that session', () => {
    host.openSession.mockClear()
    render(<AtWorkPanel state="fresh" working={[active('r1')]} namesSessions />)
    fireEvent.click(screen.getByText('working on r1'))
    // Project *and* session: a project alone would land on the launcher, which is the regression (#1189).
    expect(host.openSession).toHaveBeenCalledWith('p1', 'r1')
  })

  test("a working agent's row is a link to its session: a Ctrl+click is the browser's, for a new tab", () => {
    host.openSession.mockClear()
    render(<AtWorkPanel state="fresh" working={[active('r1')]} namesSessions />)
    const row = screen.getByRole('link', { name: /working on r1/ })
    expect(row.getAttribute('href')).toBe('/p1/r1')
    fireEvent.click(row, { ctrlKey: true })
    expect(host.openSession).not.toHaveBeenCalled()
  })

  test('a working session with no intent still gets a label', () => {
    // An unlabelled row would be a blank line you cannot tell apart from its neighbours: the
    // scope, else the project, names it.
    render(<AtWorkPanel state="fresh" working={[active('r1', { intent: '   ', scope: 'oauth-work' })]} namesSessions />)
    expect(screen.getByText('oauth-work')).toBeTruthy()
  })

  test('a session goes by the name the sidebar gives it, and holds its place only while its card says that name is being asked', () => {
    const now = new Date().toISOString()
    render(<AtWorkPanel state="fresh" working={[active('named', { title: 'Cart page' }), active('new', { startedAt: now, naming: true }), active('command', { startedAt: now })]} namesSessions />)
    expect(screen.getByText('Cart page')).toBeTruthy()
    expect(screen.queryByText('working on named')).toBeNull()
    expect(screen.getByText('Naming this session')).toBeTruthy()
    expect(screen.queryByText('working on new')).toBeNull()
    expect(screen.getByText('working on command')).toBeTruthy()
  })
})

test("a row says the step its session is at as the session's chat does, not the command it ran; and the last thing it said when that came after", () => {
  const claude = { id: 'claude-code', label: 'Claude Code', models: { models: [] }, calls: SAMPLE_CALLS }
  const doing = {
    'p1/testing': { doing: 'Bash cd /work/app && pnpm test --filter web', step: { label: 'Bash', detail: 'cd /work/app && pnpm test --filter web', summary: 'Run the web tests' }, driver: 'claude-code', calls: 3 },
    'p1/reading': { doing: 'Read src/login.ts', step: { label: 'Read', detail: 'src/login.ts' }, driver: 'claude-code', calls: 1 },
    'p1/saying': { doing: 'The tests pass.', calls: 4 },
  }
  render(<AtWorkPanel state="fresh" working={[active('testing'), active('reading'), active('saying')]} doing={doing} agentProviders={[claude]} namesSessions />)
  expect(screen.getByText('Running the web tests')).toBeTruthy()
  expect(screen.queryByText(/pnpm test/)).toBeNull()
  expect(screen.getByText('Reading login.ts')).toBeTruthy()
  expect(screen.getByText('The tests pass.')).toBeTruthy()
})

test('says it is loading until the agents are read, then that none is at work', () => {
  const { rerender } = render(<AtWorkPanel working={[]} state="unknown" namesSessions />)
  expect(screen.getByText('Loading…')).toBeTruthy()
  expect(screen.queryByText('No agent is at work.')).toBeNull()
  rerender(<AtWorkPanel working={[]} state="fresh" namesSessions />)
  expect(screen.getByText('No agent is at work.')).toBeTruthy()
  expect(screen.queryByText('Loading…')).toBeNull()
})

test("with a project picked, only its sessions are at work, and those with no project that have a copy of it; on Home, every one", async () => {
  atWork.mockResolvedValue([active('r1'), active('s1', { projectId: 'session', under: [{ id: 'p2', name: 'beta' }] })])
  const at = (projectId: string | null) => (
    <SessionsContext.Provider value={{ projectId, open: null, starting: null, gone: new Set(), deleted: () => {} }}>
      <AtWork />
    </SessionsContext.Provider>
  )
  const { rerender } = render(at(null))
  expect(await screen.findByText('working on r1')).toBeTruthy()
  expect(screen.getByText('working on s1')).toBeTruthy()
  rerender(at('p1'))
  expect(screen.getByText('working on r1')).toBeTruthy()
  expect(screen.queryByText('working on s1')).toBeNull()
  rerender(at('p2'))
  expect(screen.queryByText('working on r1')).toBeNull()
  expect(screen.getByText('working on s1')).toBeTruthy()
})
