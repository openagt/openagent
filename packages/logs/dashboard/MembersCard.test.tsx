import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ModuleHostContext, forgetRemembered, type ModuleCallResult, type ProjectSummary } from '@openagt/ui/module'
import { ShellProjectsContext, fakeHost } from '@openagt/ui/module/testing'
import type { Member } from '../src/members.js'
import { MembersCard } from './MembersCard.js'

// The Overview's Members card, from what the server part's `members` says of the team. Whose each
// session is, and which count, is src/members.test.ts's.

const NOW = new Date().toISOString()
const member = (login: string, over: Partial<Member> = {}): Member => ({ login, sessions: 0, working: 0, waiting: 0, cost: 0, ...over })
/** What a member did, as the card's line of facts says it: "3 sessions · $1.50", each fact joined by its one dot. */
const did = (words: string) => (_: string, element: Element | null) => element?.tagName === 'P' && element.textContent === words.replaceAll(' · ', '·')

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

beforeEach(() => forgetRemembered())
afterEach(cleanup)

test('each person on the team, with their sessions, what they cost and how they stand; one with none is listed too', async () => {
  show(says([member('brillout', { name: 'Rom', you: true, sessions: 3, cost: 1.5, working: 1, waiting: 2, lastAt: NOW }), member('suleimansh', { name: 'Suleiman Shahbari', avatar: 'https://avatars.example/1', sessions: 1, lastAt: NOW }), member('nitedani')]))
  const rom = await screen.findByRole('listitem', { name: 'Rom' })
  expect(within(rom).getByText(did('3 sessions · $1.50'))).toBeTruthy()
  expect(within(rom).getByText('you')).toBeTruthy()
  expect(within(rom).getByText('working')).toBeTruthy()
  expect(within(rom).getByText('2 need an answer')).toBeTruthy()
  const suleiman = screen.getByRole('listitem', { name: 'Suleiman Shahbari' })
  expect(within(suleiman).getByText(did('1 session'))).toBeTruthy()
  expect(suleiman.querySelector('img')!.getAttribute('src')).toBe('https://avatars.example/1')
  // No name and no picture on GitHub: by their username, two letters for a picture.
  const dani = screen.getByRole('listitem', { name: 'nitedani' })
  expect(within(dani).getByText('No sessions')).toBeTruthy()
  expect(within(dani).getByText('NI')).toBeTruthy()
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
  expect(await screen.findByText('Sessions of the last 30 days, all projects')).toBeTruthy()
  expect(all.host.call.mock.calls).toEqual(['session', 'p1', 'p2'].map(place => [place, 'members', { projects: ['session', 'p1', 'p2'], days: 30 }]))
  cleanup()
  const one = show(says([member('brillout')]), ['p1'])
  expect(await screen.findByText('Sessions of the last 30 days')).toBeTruthy()
  expect(one.host.call.mock.calls).toEqual([['p1', 'members', { projects: ['p1'], days: 30 }]])
})
