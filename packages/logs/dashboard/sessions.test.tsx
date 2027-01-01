import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { SessionsAt, WaitingItem } from '@openagt/ui/module'
import type { ListedSession, SessionRow, SessionsAsked } from '../src/sessions.js'

const preferences = vi.hoisted(() => ({ current: {} as Record<string, unknown> }))
vi.mock('../../ui/dashboard/lib/preferences.js', async original => ({ ...(await original<object>()), usePreferences: () => preferences.current, usePreferencesLoaded: () => true }))
vi.mock('../../sessions/dashboard/parts/server.js', () => ({ sessionsServer: { naming: async () => true, agents: async () => [] } }))
vi.mock('../../ui/dashboard/rpc/projects.js', async original => ({ ...(await original<object>()), onProjects: async () => [] }))
const { ModuleHostContext, forgetRemembered } = await import('@openagt/ui/module')
const { SessionsContext, ShellProjectsContext, WaitingContext, fakeHost } = await import('@openagt/ui/module/testing')
const { sessionsToFind, useSessionList } = await import('./sessions.js')

// The read behind both lists: what each asks its server for, when it asks again, and which rows it leaves out.

const listed = (id: string, over: Partial<SessionRow> = {}): ListedSession => ({ projectId: 'p1', projectName: 'shop', session: { id, status: 'done', startedAt: '2026-01-01T00:00:00Z', promptedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', title: id, prs: [], ...over } })
const settle = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

/** What the server has, and what it was asked, each with the project it was asked in. */
let has: ListedSession[] = []
let refusedIn: string[] = []
let asked: [string, SessionsAsked][] = []
const host = fakeHost('@openagt/logs', {
  call: async (projectId, _name, input) => {
    asked.push([projectId, input as SessionsAsked])
    if (refusedIn.includes(projectId)) return { ok: false, error: 'off here' }
    const { limit, kept = [] } = input as SessionsAsked
    return { ok: true, output: { sessions: has.filter(({ session }, at) => at < limit || kept.includes(session.id)), whole: has.length <= limit } }
  },
})

const PROJECTS = [{ id: 'p1', name: 'shop', path: '/shop', addedAt: '' }]
let at: SessionsAt
let waiting: WaitingItem[] = []
const inShell = ({ children }: { children: ReactNode }) => (
  <ModuleHostContext.Provider value={host}>
    <ShellProjectsContext.Provider value={PROJECTS}>
      <WaitingContext.Provider value={{ items: waiting, state: 'fresh', all: { items: waiting, whole: [] } }}>
        <SessionsContext.Provider value={at}>{children}</SessionsContext.Provider>
      </WaitingContext.Provider>
    </ShellProjectsContext.Provider>
  </ModuleHostContext.Provider>
)
const useList = (count = 2) => renderHook(({ count }) => useSessionList('sidebar', count), { wrapper: inShell, initialProps: { count } })
const ids = (list: ReturnType<typeof useList>) => list.result.current.sessions.map(({ session }) => session.id)

beforeEach(() => {
  vi.useFakeTimers()
  at = { projectId: 'p1', open: null, starting: null, gone: new Set(), deleted: () => {} }
  has = ['a', 'b', 'c', 'd'].map(id => listed(id))
  refusedIn = []
  asked = []
  waiting = []
  preferences.current = {}
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  forgetRemembered()
  localStorage.clear()
})

test('as many as asked for, with how many are in; asked for more, what was read stays until they come; once none is left, all are', async () => {
  const list = useList()
  expect(list.result.current.state).toBe('unknown')
  await settle()
  expect([ids(list), list.result.current.reach, asked]).toEqual([['a', 'b'], 2, [['p1', { limit: 2, kept: [] }]]])
  list.rerender({ count: 4 })
  expect(ids(list)).toEqual(['a', 'b'])
  await settle()
  expect([ids(list), list.result.current.reach]).toEqual([['a', 'b', 'c', 'd'], Infinity])
})

test('the pinned ones, the one that waits on the person and the one on the page are asked for however old', async () => {
  preferences.current = { pinnedSessions: ['d'] }
  waiting = [{ kind: 'waiting', scope: 'session', session: 'c', projectId: 'p1' } as WaitingItem]
  has = ['a', 'b', 'x', 'y', 'c', 'd', 'e'].map(id => listed(id))
  at = { ...at, open: { projectId: 'p1', sessionId: 'e' } }
  const list = useList()
  await settle()
  await settle()
  expect(asked[0]).toEqual(['p1', { limit: 3, kept: ['c', 'd'] }])
  expect(asked.at(-1)).toEqual(['p1', { limit: 3, kept: ['c', 'd', 'e'] }])
  expect(ids(list)).toEqual(['a', 'b', 'x', 'c', 'd', 'e'])
})

test('every project\'s are asked where the plugin is on: with no project, else in a project', async () => {
  at = { ...at, projectId: null }
  refusedIn = ['session']
  const list = useList()
  await settle()
  expect(asked.map(([projectId, input]) => [projectId, input.everywhere])).toEqual([['session', true], ['p1', true]])
  expect(ids(list)).toEqual(['a', 'b'])
})

test('a session deleted on this page is left out at once, though the server still has it', async () => {
  const list = useList(4)
  await settle()
  at = { ...at, gone: new Set(['b']) }
  list.rerender({ count: 4 })
  expect(ids(list)).toEqual(['a', 'c', 'd'])
  await settle()
  expect([asked.length, ids(list)]).toEqual([2, ['a', 'c', 'd']])
})

test('a session just started is read for each second until it is in and named; else the list is read every ten seconds', async () => {
  const list = useList()
  await settle()
  const reads = async (ms: number) => {
    const before = asked.length
    await settle(ms)
    return asked.length - before
  }
  expect(await reads(10_000)).toBe(1)
  at = { ...at, starting: { projectId: 'p1', sessionId: 'n', intent: 'add a footer', open: true } }
  list.rerender({ count: 2 })
  await settle()
  expect(await reads(3000)).toBe(3)
  // In, its name still asked for: its row holds the name's place.
  const { title: _none, ...unnamed } = listed('n', { status: 'running', startedAt: new Date().toISOString(), intent: 'add a footer', naming: true }).session
  has = [{ ...listed('n'), session: unnamed }, ...has]
  await settle(1000)
  expect(ids(list)).toContain('n')
  expect(await reads(3000)).toBe(3)
  has = [listed('n', { status: 'running' }), ...has.slice(1)]
  await settle(1000)
  expect(await reads(9000)).toBeLessThanOrEqual(1)
})

test('the search asks for the sessions of every project the plugin is on in, in one call, each by the name every list gives it, with all the search finds it by and says of it', async () => {
  const startedAt = '2026-01-01T00:00:00Z'
  const call = vi.fn(async (..._asked: unknown[]) => ({
    ok: true as const,
    output: [
      { id: 'a', projectId: 'p1', status: 'done', startedAt, title: 'Cart page', prompt: 'make a cart', branch: 'agent-cart', pr: { number: 2, title: 'Add a cart', state: 'merged' } },
      { id: 'b', projectId: 'session', under: ['p1'], status: 'running', startedAt, prompt: 'add a footer' },
    ],
  }))
  const finder = fakeHost('@openagt/logs', { call })
  expect(await sessionsToFind(finder, ['p1', 'session'])).toEqual([
    {
      name: 'Cart page',
      also: ['agent-cart', '#2', 'Add a cart', 'make a cart'],
      projectId: 'p1',
      opens: { session: 'a' },
      state: { mark: 'landed', word: 'done' },
      note: '#2',
      date: { label: 'Started', at: startedAt },
      facts: [{ label: 'Branch', text: 'agent-cart', code: true }, { label: 'Pull request', text: '#2 · Add a cart' }],
      text: { heading: 'Asked', body: 'make a cart' },
    },
    { name: 'add a footer', also: ['add a footer'], projectId: 'session', under: ['p1'], opens: { session: 'b' }, state: { mark: 'working', word: 'working' }, date: { label: 'Started', at: startedAt }, facts: [], text: { heading: 'Asked', body: 'add a footer' } },
  ])
  expect(call.mock.calls).toEqual([['p1', 'found', { projects: ['p1', 'session'] }]])
  expect(await sessionsToFind(finder, [])).toEqual([])
})
