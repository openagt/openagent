import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { forgetRemembered, type ActiveAgent } from '@openagt/ui/module'
import { fakeHost, renderWithHost, SessionsContext } from '@openagt/ui/module/testing'
import { SAMPLE_CALLS } from '../../ui/dashboard/test-utils.js'

const onOverview = vi.hoisted(() => vi.fn(async (): Promise<unknown> => ({ active: [], recent: [] })))
vi.mock('../../ui/dashboard/rpc/reads.js', async original => ({ ...(await original<object>()), onOverview, onAgentsDoing: async () => ({}) }))
vi.mock('../../ui/dashboard/rpc/agents.js', () => ({ onNamesRuns: async () => true, onCodingAgents: async () => [] }))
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

const host = fakeHost('@openagt/sessions', { agentHref: (projectId, agentId) => `/${projectId}/${agentId}` })
const render = (ui: Parameters<typeof renderWithHost>[0]) => renderWithHost(ui, host)

const active = (agentId: string, over: Partial<ActiveAgent> = {}): ActiveAgent => ({
  projectId: 'p1',
  projectName: 'gemstack',
  agentId: agentId,
  status: 'running',
  startedAt: '2026-07-25T09:00:00.000Z',
  updatedAt: '2026-07-25T10:00:00.000Z',
  intent: `working on ${agentId}`,
  ...over,
})

describe('At work (#1139)', () => {
  test('lists the working sessions under the "currently working" description, with no Current/Recent split', () => {
    render(<AtWorkPanel state="fresh" working={[active('r1')]} namesRuns />)
    expect(screen.getByText('Agents currently working')).toBeTruthy()
    expect(screen.getByText('working on r1')).toBeTruthy()
    // The columns are gone: no "Current" eyebrow, and no "Recent" list — the sidebar's session
    // list already carries the finished sessions.
    expect(screen.queryByText('Current')).toBeNull()
    expect(screen.queryByText('Recent')).toBeNull()
  })

  test('clicking a working agent opens that session', () => {
    host.openAgent.mockClear()
    render(<AtWorkPanel state="fresh" working={[active('r1')]} namesRuns />)
    fireEvent.click(screen.getByText('working on r1'))
    // Project *and* run: a project alone would land on the launcher, which is the regression (#1189).
    expect(host.openAgent).toHaveBeenCalledWith('p1', 'r1')
  })

  test("a working agent's row is a link to its session: a Ctrl+click is the browser's, for a new tab", () => {
    host.openAgent.mockClear()
    render(<AtWorkPanel state="fresh" working={[active('r1')]} namesRuns />)
    const row = screen.getByRole('link', { name: /working on r1/ })
    expect(row.getAttribute('href')).toBe('/p1/r1')
    fireEvent.click(row, { ctrlKey: true })
    expect(host.openAgent).not.toHaveBeenCalled()
  })

  test('a working session with no intent still gets a label', () => {
    // An unlabelled row would be a blank line you cannot tell apart from its neighbours: the
    // scope, else the project, names it.
    render(<AtWorkPanel state="fresh" working={[active('r1', { intent: '   ', scope: 'oauth-work' })]} namesRuns />)
    expect(screen.getByText('oauth-work')).toBeTruthy()
  })

  test('a run goes by the name the sidebar gives it, and holds its place only while its card says that name is being asked', () => {
    const now = new Date().toISOString()
    render(<AtWorkPanel state="fresh" working={[active('named', { title: 'Cart page' }), active('new', { startedAt: now, naming: true }), active('command', { startedAt: now })]} namesRuns />)
    expect(screen.getByText('Cart page')).toBeTruthy()
    expect(screen.queryByText('working on named')).toBeNull()
    expect(screen.getByText('Naming this session')).toBeTruthy()
    expect(screen.queryByText('working on new')).toBeNull()
    expect(screen.getByText('working on command')).toBeTruthy()
  })
})

describe('At work (#1648)', () => {
  test('a run on another computer says which; this computer\'s own does not', () => {
    render(<AtWorkPanel state="fresh" working={[active('theirs', { computer: { name: 'rom-thinkpad-x280' } }), active('mine')]} namesRuns />)
    expect(screen.getByText('on rom-thinkpad-x280')).toBeTruthy()
    expect(screen.getAllByText(/^on /)).toHaveLength(1)
    // Drawn as a computer.
    expect(document.querySelector('.lucide-laptop')).toBeTruthy()
  })
})

test("a row says the step its run is at as the run's chat does, not the command it ran; and the last thing it said when that came after", () => {
  const claude = { id: 'claude-code', label: 'Claude Code', models: { models: [] }, calls: SAMPLE_CALLS }
  const doing = {
    'p1/testing': { doing: 'Bash cd /work/app && pnpm test --filter web', step: { label: 'Bash', detail: 'cd /work/app && pnpm test --filter web', summary: 'Run the web tests' }, driver: 'claude-code', calls: 3 },
    'p1/reading': { doing: 'Read src/login.ts', step: { label: 'Read', detail: 'src/login.ts' }, driver: 'claude-code', calls: 1 },
    'p1/saying': { doing: 'The tests pass.', calls: 4 },
  }
  render(<AtWorkPanel state="fresh" working={[active('testing'), active('reading'), active('saying')]} doing={doing} codingAgents={[claude]} namesRuns />)
  expect(screen.getByText('Running the web tests')).toBeTruthy()
  expect(screen.queryByText(/pnpm test/)).toBeNull()
  expect(screen.getByText('Reading login.ts')).toBeTruthy()
  expect(screen.getByText('The tests pass.')).toBeTruthy()
})

test('says it is loading until the agents are read, then that none is at work', () => {
  const { rerender } = render(<AtWorkPanel working={[]} state="unknown" namesRuns />)
  expect(screen.getByText('Loading…')).toBeTruthy()
  expect(screen.queryByText('No agent is at work.')).toBeNull()
  rerender(<AtWorkPanel working={[]} state="fresh" namesRuns />)
  expect(screen.getByText('No agent is at work.')).toBeTruthy()
  expect(screen.queryByText('Loading…')).toBeNull()
})

test("with a project picked, only its sessions are at work, and those with no project that have a copy of it; on Home, every one", async () => {
  onOverview.mockResolvedValue({ active: [active('r1'), active('s1', { projectId: 'session', under: [{ id: 'p2', name: 'beta' }] })], recent: [] })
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
