import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ModuleHostContext, NO_PROJECT, forgetRemembered, type ReadState, type WaitingItem } from '@openagt/ui/module'
import { SessionsContext, WaitingContext, fakeHost } from '@openagt/ui/module/testing'
import type { ListedSession, SessionRow } from './sessions.js'

const preferences = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
vi.mock('../../ui/dashboard/lib/preferences.js', async original => ({ ...(await original<object>()), usePreferences: () => preferences.current, usePreferencesLoaded: () => true }))
// The sessions of a list, as its own read has them (`useSessionList`, which `sessions.test.tsx` tests), and what each list asked for.
const list = vi.hoisted(() => ({ read: { sessions: [], state: 'fresh', reach: Infinity } as unknown, asked: vi.fn((_count: number) => {}) }))
vi.mock('./sessions.js', async original => ({
  ...(await original<object>()),
  useSessionList: (_list: string, count: number) => {
    list.asked(count)
    return list.read
  },
}))
const { LogsPage } = await import('./LogsPage.js')
const { SidebarLog } = await import('./SidebarLog.js')

// The Logs page: the sessions, the last prompted first, in one list cut by day, each day with
// what its sessions cost; a word over the list picks one status. The sidebar's Log lists the same ones.

const HOUR = 60 * 60_000
const at = (ms: number) => new Date(ms).toISOString()
const now = Date.now()
const noon = new Date(new Date().setHours(12, 0, 0, 0)).getTime()

let host = fakeHost('@openagt/logs')
beforeEach(() => {
  host = fakeHost('@openagt/logs')
})
afterEach(() => {
  cleanup()
  preferences.current = {}
  forgetRemembered()
  list.asked.mockClear()
  localStorage.clear()
  // A test that opened the page at a pick's query leaves the next one at none.
  window.history.replaceState(null, '', '/')
})

/** A session started `ago` ms ago, done unless said otherwise. */
const session = (id: string, ago: number, over: Partial<SessionRow> = {}): SessionRow => ({ id, status: 'done', startedAt: at(now - ago), promptedAt: at(now - ago), updatedAt: at(now - ago), prs: [], ...over })
/** Sessions of the project p1. */
const ofAlpha = (...sessions: SessionRow[]): ListedSession[] => sessions.map(session => ({ projectId: 'p1', projectName: 'alpha', session }))
const needs = (id: string, words: string, detail: string, mark: WaitingItem['mark']) => ({ kind: 'waiting', module: 'some', scope: 'session', session: id, id: `${mark}:${id}`, words, detail, mark, projectId: 'p1', projectName: 'alpha' }) as WaitingItem

/** The page, or what else draws the sessions, inside what the shell gives it: the sessions read, every project's unless `projectId`, and what waits on the person. */
const inShell = (sessions: ListedSession[], { waiting = [], projectId = null, state = 'fresh', reach = Infinity }: { waiting?: WaitingItem[]; projectId?: string | null; state?: ReadState; reach?: number } = {}, drawn = <LogsPage />) => {
  list.read = { sessions, state, reach }
  return (
    <ModuleHostContext.Provider value={host}>
      <WaitingContext.Provider value={{ items: waiting, state: 'fresh', all: { items: waiting, whole: [] } }}>
        <SessionsContext.Provider value={{ projectId, open: null, starting: null, gone: new Set(), deleted: () => {} }}>{drawn}</SessionsContext.Provider>
      </WaitingContext.Provider>
    </ModuleHostContext.Provider>
  )
}
const row = (title: string) => screen.getAllByText(title)[0]!.closest('li')!

test('with no session it says so where they would stand, once they are read, and lists none', () => {
  const { rerender } = render(inShell([], { state: 'unknown' }))
  expect(screen.getByText('Loading…')).toBeTruthy()
  rerender(inShell([]))
  expect(screen.getByText('No sessions yet.')).toBeTruthy()
  expect(screen.queryByRole('list')).toBeNull()
})

describe("the sidebar's Log and the page list the same sessions (#2996)", () => {
  const sessions: ListedSession[] = [
    ...ofAlpha(session('r1', 1000, { status: 'waiting', title: 'Asks' }), session('r2', 2000, { status: 'running', title: 'Works' }), session('r3', 40 * 24 * HOUR, { title: 'Old' })),
    // A project without a thing of its own, a session with no project, and one with a copy of a project.
    { projectId: 'p2', projectName: 'beta', session: session('r4', 3000, { title: 'Elsewhere' }) },
    { projectId: 'session', projectName: '', session: session('s1', 4000, { title: 'Of no project' }) },
    { projectId: 'session', projectName: '', session: session('s2', 5000, { title: 'With a copy', under: [{ id: 'p1', name: 'alpha' }] }) },
  ]
  const sidebar = <SidebarLog />
  const linked = () => new Set(screen.getAllByRole('link').map(link => link.getAttribute('href')))

  test.each([
    ['every project', null, sessions],
    ['one project', 'p1', sessions.filter(({ projectId, session }) => projectId === 'p1' || session.under)],
  ])('with %s showing: the ones with no project and the one that waits among them', (_, projectId, listed) => {
    const waiting = [needs('r1', 'Needs answer', 'Which one?', 'question')]
    // The pinned one stands in its place on the page, marked; the sidebar has it over its Log.
    preferences.current = { pinnedSessions: ['r3'] }
    render(inShell(listed, { projectId, waiting }, sidebar))
    const inSidebar = linked()
    expect(inSidebar.size).toBe(listed.length)
    cleanup()
    render(inShell(listed, { projectId, waiting }))
    expect(linked()).toEqual(inSidebar)
    expect(screen.queryByText('Waiting on human')).toBeNull()
    expect(within(row('Old')).getByText('Pinned')).toBeTruthy()
    expect(screen.getAllByText('Pinned')).toHaveLength(1)
    expect(screen.getAllByRole('listitem').at(-1)!.textContent).toContain('Old')
  })
})

test('a session stands at its last prompt, whoever sent it: an old one prompted again is first, under that day and at that time', () => {
  const again = { ...session('r1', 3 * 24 * HOUR, { title: 'Prompted again' }), promptedAt: at(now) }
  render(inShell(ofAlpha(session('r2', 24 * HOUR, { title: 'Started later' }), again)))
  expect(screen.getAllByRole('heading', { level: 2 })[0]!.textContent).toBe('Today')
  expect(screen.getAllByRole('listitem').map(item => within(item).getAllByRole('link')[0]!.textContent)).toEqual(['Prompted again', 'Started later'])
  expect(row('Prompted again').textContent).toContain(new Date(at(now)).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))
})

test('the sessions cut by day, each day with what its sessions cost; a session by its name, what it was asked under the pointer, how long it took; a chip shows one status', () => {
  const page = inShell(
    ofAlpha(
      session('r1', 1000, { endedAt: at(now), title: 'Login page', intent: 'make the login page', cost: 0.5 }),
      session('r2', 2000, { status: 'failed', intent: 'break it', cost: 0.25 }),
      { ...session('r3', 0, { intent: 'yesterday work', cost: 1 }), startedAt: at(noon - 24 * HOUR), promptedAt: at(noon - 24 * HOUR), endedAt: at(noon - 24 * HOUR + 120_000) },
    ),
  )
  const { unmount } = render(page)
  expect(screen.getAllByText('Today')[0]!.closest('h2')!.textContent).toBe('Today $0.75')
  expect(screen.getAllByText('Yesterday')[0]!.closest('h2')!.textContent).toBe('Yesterday $1.00')
  // Its name, with what it was asked under the pointer; a session with no name is its ask.
  expect(within(row('Login page')).getByRole('link', { name: 'Login page' }).getAttribute('title')).toBe('make the login page')
  expect(row('yesterday work').textContent).toContain('2m')
  // A word per status the sessions have, each with its count; its pick is kept in the page's query, in the place of the last
  // one, so Back leaves the page, and the page's path names no page below it.
  // A status is one word on its chip and beside a session's dot.
  expect(within(row('break it')).getByText(/^Failed/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /^Failed/ }))
  expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, 'status=failed')
  expect(screen.queryAllByText('Login page')).toHaveLength(0)
  expect(screen.getAllByText('break it').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: /^All/ }))
  expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, '')
  expect(screen.getAllByText('Login page').length).toBeGreaterThan(0)
  // Opened at the query of a pick (a reload, Back from a session), the page shows the list the person left.
  unmount()
  window.history.replaceState(null, '', '/logs?status=failed')
  render(page)
  expect(screen.getAllByText('break it').length).toBeGreaterThan(0)
  expect(screen.queryAllByText('Login page')).toHaveLength(0)
  cleanup()
  // A status no session has any more shows them all.
  window.history.replaceState(null, '', '/logs?status=stopped')
  render(page)
  expect(screen.getAllByText('Login page').length).toBeGreaterThan(0)
  // A row opens its session.
  fireEvent.click(screen.getAllByText('Login page')[0]!.closest('a')!)
  expect(host.openSession).toHaveBeenCalledWith('p1', 'r1')
})

test("a session's name is a link to the session: the keyboard reaches it, it opens the session once, on a phone too, and a Ctrl+click is the browser's", () => {
  render(inShell(ofAlpha(session('r1', 1000, { title: 'Login page' }))))
  const link = screen.getByRole('link', { name: 'Login page' })
  expect(link.getAttribute('href')).toBe('/p1/r1')
  expect(fireEvent.click(link, { ctrlKey: true })).toBe(true)
  expect(host.openSession).not.toHaveBeenCalled()
  fireEvent.click(link)
  expect(host.openSession.mock.calls).toEqual([['p1', 'r1']])
})

test("each status is the sidebar's mark and word: a waiting session's hexagon is in the waiting colour and it needs an answer, and one that ended is a quiet outline", () => {
  render(inShell(ofAlpha(session('r1', 1000, { status: 'waiting', title: 'Asks' }), session('r2', 2000, { title: 'Ended' }))))
  const mark = (title: string) => row(title).querySelector('svg')!.getAttribute('class')
  expect(mark('Asks')).toContain('text-warning')
  expect(mark('Ended')).toContain('text-faint-foreground')
  // The two words of "Waiting on human" for a session parked on a question: one word for one state.
  expect(row('Asks').textContent).toContain('Needs answer')
})

test("a session stands as its sidebar row does: one that waits on the person waits, in the words of its item, under a chip of its own first; one stopped is stopped, also when its pull request merged; done is one chip, merged or not (#3161)", () => {
  const open = { number: 50, url: 'https://example.com/pull/50' }
  const landed = { number: 51, url: 'https://example.com/pull/51' }
  const sessions = [session('r1', 41 * 60_000, { title: 'Open request', prs: [{ ...open, state: 'open' }] }), session('r2', 50 * 60_000, { status: 'stopped', title: 'Image paste', prs: [{ ...landed, state: 'merged' }] }), session('r3', 60 * 60_000, { title: 'Plain done', prs: [{ number: 49, url: 'u', state: 'open' }] }), session('r4', 70 * 60_000, { title: 'Merged work', prs: [{ number: 48, url: 'v', state: 'merged' }] })]
  render(inShell(ofAlpha(...sessions), { waiting: [needs('r1', 'Needs merge', '#50', 'pull-request')] }))
  // Its hexagon waits, and its line says what it needs, not that it is done, both in the colour of what it needs (a merge
  // green), as every list of what waits says it.
  expect(within(row('Open request')).getByText('Needs merge').className).toContain('text-success')
  expect(row('Open request').textContent).not.toMatch(/Done/)
  expect(row('Open request').querySelector('svg')!.getAttribute('class')).toContain('text-success')
  // Stopped, its pull request merged later: stopped still, its number a link to the request.
  expect(within(row('Image paste')).getByText(/^Stopped/)).toBeTruthy()
  expect(within(row('Image paste')).getByRole('link', { name: '#51' }).getAttribute('href')).toBe(landed.url)
  // A request still open: the session is done.
  expect(within(row('Plain done')).getByText(/^Done/)).toBeTruthy()
  // Merged: done too, its mark another.
  expect(within(row('Merged work')).getByText(/^Done/)).toBeTruthy()
  expect(row('Merged work').querySelector('svg')!.innerHTML).not.toBe(row('Plain done').querySelector('svg')!.innerHTML)
  // The chips: All, then what waits on the person, each with its count; a session under one chip only.
  const chips = screen.getAllByRole('button').filter(button => /^(All|Waiting|Done|Merged|Stopped)/.test(button.textContent ?? ''))
  expect(chips.map(chip => chip.textContent)).toEqual(['All4', 'Waiting1', 'Done2', 'Stopped1'])
  fireEvent.click(chips[1]!)
  expect(host.adjustPage).toHaveBeenLastCalledWith(undefined, 'status=waiting')
  expect(screen.getAllByText('Open request').length).toBeGreaterThan(0)
  expect(screen.queryAllByText('Plain done')).toHaveLength(0)
  expect(screen.queryAllByText('Image paste')).toHaveLength(0)
})

test("a session that opened more than one pull request names every one, a copy's of another repository saying which", () => {
  const [merged, open, copy] = [2518, 2521, 4].map(number => ({ number, url: `https://github.com/o/r/pull/${number}` }))
  render(inShell(ofAlpha(session('r1', 2000, { title: 'Three requests', prs: [{ ...merged!, state: 'merged' }, { ...open!, state: 'open' }, { ...copy!, repo: 'site' }] }), session('r2', 4000, { title: 'One request', prs: [{ number: 49, url: 'x' }] }))))
  const links = (title: string) => within(row(title)).getAllByRole('link').filter(link => link.textContent?.startsWith('#')).map(link => link.getAttribute('title'))
  expect(links('Three requests')).toEqual(['Pull request #2518', 'Pull request #2521', 'Pull request #4 of site'])
  expect(links('One request')).toEqual(['Pull request #49'])
})

test("a row's press opens the session: Answer where its question waits, Review for any other", () => {
  render(inShell(ofAlpha(session('r1', 1000, { status: 'waiting', title: 'Asks' }), session('r2', 2000, { title: 'Ended' }))))
  const answer = screen.getByRole('link', { name: 'Answer: Asks' })
  expect(answer.getAttribute('href')).toBe('/p1/r1')
  fireEvent.click(answer)
  fireEvent.click(screen.getByRole('link', { name: 'Review: Ended' }))
  expect(host.openSession.mock.calls).toEqual([['p1', 'r1'], ['p1', 'r2']])
})

test("a session waiting on a question took nothing yet: its end so far is only its last turn's", () => {
  render(inShell(ofAlpha(session('r1', 120_000, { status: 'waiting', endedAt: at(now - 60_000), title: 'Asks' }), session('r2', 240_000, { status: 'stopped', endedAt: at(now - 120_000), title: 'Halted' }))))
  expect(row('Asks').textContent).not.toMatch(/\dm/)
  expect(row('Halted').textContent).toContain('2m')
})

test('a session goes by the name every list gives it: with no short name and no prompt, its branch; with none of these, its id', () => {
  render(inShell(ofAlpha(session('r1', 1000, { branch: 'agent-fix-header' }), session('r2', 2000))))
  expect(screen.getAllByRole('link', { name: 'agent-fix-header' }).length).toBeGreaterThan(0)
  expect(screen.getAllByRole('link', { name: 'r2' }).length).toBeGreaterThan(0)
})

test("a session's branch keeps its ending where its column is too narrow: sessions started the same minute differ only there", () => {
  const branches = ['agent-2026-11-15T18-12-13-950Z', 'agent-2026-11-15T18-12-19-219Z']
  render(inShell(ofAlpha(...branches.map((branch, i) => session(`r${i}`, i * 1000, { title: `Session ${i}`, branch })))))
  for (const branch of branches) {
    const column = screen.getByTitle(branch)
    // Said whole to a screen reader; drawn as a start that gives way and an ending that stays.
    expect(within(column).getByText(branch).className).toContain('sr-only')
    expect(within(column).getByText(branch.slice(-10)).className).toContain('shrink-0')
  }
})

test("each session says whose it is: their picture where the project's git host knows them, else two letters; the scheduler's clock for one it started; a very old one has no mark, and its name stays in line", async () => {
  vi.mocked(host.call).mockImplementation(async (_projectId, name) => (name === 'people' ? { ok: true, output: [{ email: 'ada@x.dev', login: 'ada', avatar: 'https://avatars.githubusercontent.com/u/1' }] } : { ok: false, error: `nothing answers ${name}` }))
  render(inShell(ofAlpha(session('r1', 1000, { title: 'Hers', person: 'ada@x.dev' }), session('r2', 2000, { title: 'His', person: 'git@brillout.com' }), session('r3', 3000, { title: 'Very old' }), session('r4', 4000, { title: 'Sync', person: 'ada@x.dev', scheduled: 'triage' }))))
  await waitFor(() => expect(within(row('Hers')).getByRole('img', { name: 'ada@x.dev · ada' }).querySelector('img')?.getAttribute('src')).toBe('https://avatars.githubusercontent.com/u/1'))
  expect(within(row('His')).getByRole('img', { name: 'git@brillout.com' }).textContent).toBe('BR')
  expect(within(row('Sync')).getByRole('img', { name: 'Scheduler · /triage' })).toBeTruthy()
  expect(within(row('Very old')).queryByRole('img')).toBeNull()
  expect(row('Very old').querySelector('span.size-5')).toBeTruthy()
  // Each person once, however many sessions are theirs.
  expect(vi.mocked(host.call).mock.calls.filter(([, name]) => name === 'people').at(-1)).toEqual([NO_PROJECT, 'people', { project: 'p1', emails: ['ada@x.dev', 'git@brillout.com'] }])
})

test("a session an agent's account started shows its person with a small clock, and says both", () => {
  render(inShell(ofAlpha(session('r1', 1000, { title: 'Its issue', person: '1005638+brillout@users.noreply.github.com', personName: 'Rom', startedBy: 'brillout-agent' }), session('r2', 2000, { title: 'Hers', person: 'ada@x.dev' }))))
  expect(within(row('Its issue')).getByRole('img', { name: 'Rom · started by brillout-agent' }).hasAttribute('data-clocked')).toBe(true)
  expect(row('Hers').querySelector('[data-clocked]')).toBeNull()
})

test('a session whose work never left this computer says what it needs as what waits on its session says it, and how much', () => {
  const sessions = [session('r1', 3000, { title: 'Committed a login page' }), session('r2', 2000, { title: 'Left files' }), session('r3', 1000, { title: 'Pushed' })]
  render(inShell(ofAlpha(...sessions), { waiting: [needs('r1', 'Needs push', '1 commit', 'branch'), needs('r2', 'Needs commit', '2 files', 'changes')] }))
  // Two facts of the line, joined by its one dot as its others are.
  expect(row('Committed a login page').textContent).toContain('Needs push·1 commit')
  expect(row('Left files').textContent).toContain('Needs commit·2 files')
  expect(row('Pushed').textContent).not.toMatch(/Needs/)
})

test("a session with no project says so, names the projects it has copies of, and opens on its own page; with every project showing, any other names its project", () => {
  const under = [{ id: 'p1', name: 'alpha' }, { id: 'p2', name: 'beta' }]
  render(inShell([...ofAlpha(session('r1', 1000, { title: 'In the project' })), { projectId: 'session', projectName: '', session: session('s1', 2000, { title: 'Edited both READMEs', under }) }, { projectId: 'session', projectName: '', session: session('s2', 3000, { title: 'Greeting' }) }]))
  expect(within(row('Edited both READMEs')).getByText('No project · alpha, beta')).toBeTruthy()
  expect(within(row('Greeting')).getByText('No project')).toBeTruthy()
  expect(within(row('In the project')).getByText('alpha')).toBeTruthy()
  const link = screen.getByRole('link', { name: 'Edited both READMEs' })
  expect(link.getAttribute('href')).toBe('/session/s1')
  fireEvent.click(link)
  expect(host.openSession.mock.calls).toEqual([['session', 's1']])
})

describe('scrolled to its end', () => {
  /** What watches the end of the page, while it does. */
  let watching: ((entries: { isIntersecting: boolean }[]) => void)[] = []
  /** The element watched last. */
  let watched: Element | undefined
  beforeEach(() => {
    watching = []
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private seen: (typeof watching)[number]) {}
        observe(element: Element) {
          watched = element
          watching.push(this.seen)
        }
        disconnect() {
          watching = watching.filter(one => one !== this.seen)
        }
      },
    )
  })
  afterEach(() => vi.unstubAllGlobals())
  const toEnd = () => act(() => watching.at(-1)!([{ isIntersecting: true }]))
  const sessions = (count: number, over: (at: number) => Partial<SessionRow> = () => ({})) => ofAlpha(...Array.from({ length: count }, (_, i) => session(`r${i}`, i * 1000, { title: `Session ${i}`, ...over(i) })))
  const drawn = () => screen.getAllByRole('link', { name: /^Session \d+$/ }).length

  test('it draws 50, then twice as many, and asks for older ones, until none is left', () => {
    const { rerender } = render(inShell(sessions(50), { reach: 50 }))
    expect(drawn()).toBe(50)
    expect(list.asked).toHaveBeenLastCalledWith(50)
    expect(screen.getByText('The 50 most recently prompted sessions on this computer. Scroll for older ones.')).toBeTruthy()
    toEnd()
    expect(list.asked).toHaveBeenLastCalledWith(100)
    // They are not in yet: the end, still in view, asks for no more meanwhile.
    expect(watching).toHaveLength(0)
    rerender(inShell(sessions(80), { reach: Infinity }))
    expect(drawn()).toBe(80)
    expect(screen.getByText('All sessions on this computer, most recently prompted first.')).toBeTruthy()
    expect(document.querySelector('[data-log-end]')).toBeNull()
  })

  test('read while its loading shape was seen, the shape stays a moment more: the end is watched once it is drawn', () => {
    vi.useFakeTimers()
    try {
      const { rerender } = render(inShell([], { state: 'unknown', reach: 0 }))
      act(() => void vi.advanceTimersByTime(250))
      rerender(inShell(sessions(50), { reach: 50 }))
      expect(screen.queryAllByRole('link', { name: /^Session/ })).toHaveLength(0)
      act(() => void vi.advanceTimersByTime(300))
      expect([drawn(), watching.length]).toEqual([50, 1])
      expect(watched).toBe(document.querySelector('[data-log-end]'))
    } finally {
      vi.useRealTimers()
    }
  })

  test('a status few sessions have, or none read yet, is looked for in the older ones too, its chip staying meanwhile', () => {
    window.history.replaceState(null, '', '/logs?status=failed')
    const { rerender } = render(inShell(sessions(50), { reach: 50 }))
    expect(screen.queryAllByRole('link', { name: /^Session/ })).toHaveLength(0)
    expect(screen.getByRole('button', { name: /^Failed/ })).toBeTruthy()
    toEnd()
    rerender(inShell(sessions(60, i => (i === 55 ? { status: 'failed' } : {})), { reach: Infinity }))
    expect(screen.getAllByRole('link', { name: /^Session \d+$/ }).map(link => link.textContent)).toEqual(['Session 55'])
  })
})
