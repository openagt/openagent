import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ModuleHostContext, forgetRemembered, type ModuleCallResult, type ProjectSummary } from '@openagt/ui/module'
import { ShellProjectsContext, fakeHost } from '@openagt/ui/module/testing'
import type { Member } from '../src/members.js'
import { MembersCard } from './MembersCard.js'

// The Overview's Members card, from what the server part's `members` says of the team. Whose each
// session is, and which count, is src/members.test.ts's.

const NOW = new Date().toISOString()
const member = (login: string, over: Partial<Member> = {}): Member => ({ login, sessions: 0, cost: 0, ...over })
/** How long a member's bar is, of the longest one there can be; none for a member with no bar. */
const barOf = (row: HTMLElement) => row.querySelector<HTMLElement>('[data-bar]')?.style.width

const PROJECTS = ['p1', 'p2'].map(id => ({ id, name: id, path: `/${id}` })) as ProjectSummary[]

/** The card on the Overview of `shown`, on a computer with two projects, where the server part answers `answer`. */
function show(answer: (place: string) => ModuleCallResult, shown: string[] = ['p1', 'p2']) {
  const host = fakeHost('@openagt/logs', { call: async place => answer(place) })
  const drawn = render(
    <ShellProjectsContext.Provider value={PROJECTS}>
      <ModuleHostContext.Provider value={host}>
        <MembersCard projects={shown.map(id => ({ id, name: id, remote: 'github.com/me/project' }))} />
      </ModuleHostContext.Provider>
    </ShellProjectsContext.Provider>,
  )
  return { host, ...drawn }
}
const says = (output: Member[] | null) => (): ModuleCallResult => ({ ok: true, output })

beforeEach(() => {
  forgetRemembered()
  localStorage.clear()
})
afterEach(cleanup)

test('each person on the team, with their share of what the sessions of all cost, and in how many sessions: the longest bar is the most, and no dollars and no states are said', async () => {
  show(says([member('brillout', { name: 'Rom', you: true, sessions: 3, cost: 60, lastAt: NOW }), member('suleimansh', { name: 'Suleiman Shahbari', avatar: 'https://avatars.example/1', sessions: 5, cost: 39.9, lastAt: NOW }), member('jo-dev', { sessions: 1, cost: 0.1, lastAt: NOW }), member('nitedani')]))
  const rom = await screen.findByRole('listitem', { name: 'Rom' })
  expect(rom.textContent).toBe('RORomyou60% of usage3 sessions')
  expect(barOf(rom)).toBe('100%')
  const suleiman = screen.getByRole('listitem', { name: 'Suleiman Shahbari' })
  expect(suleiman.textContent).toContain('40% of usage5 sessions')
  expect(barOf(suleiman)).toBe('66.5%')
  expect(suleiman.querySelector('img')!.getAttribute('src')).toBe('https://avatars.example/1')
  // Next to nothing is not said as nothing.
  expect(screen.getByRole('listitem', { name: 'jo-dev' }).textContent).toContain('<1% of usage1 session')
  // No name and no picture on GitHub: by their username, two letters for a picture; no session, no bar.
  const dani = screen.getByRole('listitem', { name: 'nitedani' })
  expect(within(dani).getByText('No sessions')).toBeTruthy()
  expect(within(dani).getByText('NI')).toBeTruthy()
  expect(barOf(dani)).toBeUndefined()
})

test('a member whose sessions have no cost said has no bar and no share, and the pointer over them says why', async () => {
  show(says([member('brillout', { sessions: 2, cost: 5, lastAt: NOW }), member('suleimansh', { sessions: 4, lastAt: NOW })]))
  const suleiman = await screen.findByRole('listitem', { name: 'suleimansh' })
  expect(suleiman.textContent).toBe('SUsuleimansh4 sessions')
  expect(barOf(suleiman)).toBeUndefined()
  expect(within(screen.getByRole('listitem', { name: 'brillout' })).getByText('100%')).toBeTruthy()
  fireEvent.mouseEnter(suleiman)
  fireEvent.mouseMove(suleiman)
  expect(await screen.findByText(/cost unknown: their agent provider did not report it$/)).toBeTruthy()
})

test('the pointer over a member says who they are on their git host, and when they last started a session', async () => {
  show(says([member('brillout', { name: 'Rom', sessions: 3, cost: 5, lastAt: NOW })]))
  const rom = await screen.findByRole('listitem', { name: 'Rom' })
  fireEvent.mouseEnter(rom)
  fireEvent.mouseMove(rom)
  expect(await screen.findByText(/^@brillout · last session started \d+s ago$/)).toBeTruthy()
})

test('its dropdown picks the timespan, a month at first: the members stay while it is read, and the pick is there on the next visit', async () => {
  let answer: (() => void) | undefined
  const { host, unmount } = show(() => ({ ok: true, output: [member('brillout', { sessions: 1, cost: 1, lastAt: NOW })] }))
  await screen.findByRole('listitem', { name: 'brillout' })
  host.call.mockImplementation(() => new Promise<ModuleCallResult>(resolve => (answer = () => resolve({ ok: true, output: [member('suleimansh', { sessions: 1, cost: 1, lastAt: NOW })] }))))
  fireEvent.click(screen.getByRole('button', { name: 'Timespan: 1 month' }))
  expect((await screen.findAllByRole('menuitemradio')).map(item => item.textContent)).toEqual(['1 week', '1 month', '3 months', 'All time'])
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'All time' }))
  await waitFor(() => expect(host.call).toHaveBeenLastCalledWith('session', 'members', { projects: ['session', 'p1', 'p2'] }))
  expect(screen.getByRole('listitem', { name: 'brillout' })).toBeTruthy()
  answer!()
  expect(await screen.findByRole('listitem', { name: 'suleimansh' })).toBeTruthy()
  unmount()
  show(says([member('brillout')]))
  expect(await screen.findByRole('button', { name: 'Timespan: All time' })).toBeTruthy()
})

test('its link opens Settings › Team, where the people it lists are added', async () => {
  const { host } = show(says([member('brillout')]))
  fireEvent.click(within(await screen.findByRole('region', { name: 'Members' })).getByRole('link', { name: 'Team' }))
  expect(host.openSettings).toHaveBeenCalledWith('team')
})

test('with Team mode off there is no card', async () => {
  const { host, container } = show(says(null))
  await waitFor(() => expect(host.call).toHaveBeenCalled())
  await Promise.all(vi.mocked(host.call).mock.results.map(({ value }) => value as Promise<unknown>))
  expect(container.childElementCount).toBe(0)
})

test('everywhere, the sessions with no project count too, asked where the package is on; on one project, that one alone', async () => {
  const all = show(place => (place === 'p2' ? { ok: true, output: [member('brillout')] } : { ok: false, error: '@openagt/logs is no module of this project' }))
  expect(await screen.findByRole('listitem', { name: 'brillout' })).toBeTruthy()
  expect(all.host.call.mock.calls).toEqual(['session', 'p1', 'p2'].map(place => [place, 'members', { projects: ['session', 'p1', 'p2'], days: 30 }]))
  cleanup()
  const one = show(says([member('brillout')]), ['p1'])
  expect(await screen.findByRole('listitem', { name: 'brillout' })).toBeTruthy()
  expect(one.host.call.mock.calls).toEqual([['p1', 'members', { projects: ['p1'], days: 30 }]])
})
