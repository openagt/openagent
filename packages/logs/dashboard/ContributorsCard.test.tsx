import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ModuleHostContext, type ModuleAgent, type ModuleHost, type ModuleHostPerson } from '@openagt/ui/module'
import { fakeHost, type FakeHost } from '@openagt/ui/module/testing'
import { ContributorsCard } from './ContributorsCard.js'

// The Overview's Contributors card, from the server part's `people` in each project and the git host's
// accounts behind their emails. The tally itself is src/people.test.ts's.

const NOW = new Date().toISOString()
/** What a person did, as the card's line of facts says it: "3 runs · $1.50 · 2 commits", each fact joined by its one dot. */
const did = (words: string) => (_: string, element: Element | null) => element?.tagName === 'P' && element.textContent === words.replaceAll(' · ', '·')
const person = (email: string, over: Record<string, unknown> = {}) => ({ person: email, runs: 0, running: 0, waiting: 0, cost: 0, commits: 0, lastAt: NOW, ...over })

/** A host whose server part's `people` says `people`; the runs it lists are `runs`, and with none it cannot list them. */
function hostWith(people: unknown[], accounts: ModuleHostPerson[], runs?: unknown[]): FakeHost {
  return fakeHost('@openagt/logs', {
    call: async () => ({ ok: true as const, output: people }),
    agents: async () => {
      if (!runs) throw new Error('no runs listed')
      return runs as ModuleAgent[]
    },
    people: async () => accounts,
  })
}

const show = (host: ModuleHost) =>
  render(
    <ModuleHostContext.Provider value={host}>
      <ContributorsCard projects={[{ id: 'p1', name: 'alpha', remote: 'github.com/me/project' }]} />
    </ModuleHostContext.Provider>,
  )

afterEach(cleanup)

test("each contributor by the name git knows, their picture where the git host knows their account, else two letters; a picture that does not load gives way to the letters", async () => {
  const host = hostWith(
    [person('git@brillout.com', { name: 'Romuald Brillout', commits: 1 }), person('s@a.dev', { name: 'Suleiman Shahbari', runs: 3, cost: 1.5, commits: 2, you: true }), person('new@z.dev')],
    [
      { email: 'git@brillout.com', login: 'brillout', avatar: 'https://avatars.githubusercontent.com/u/1' },
      { email: 's@a.dev', login: 'suleimansh', avatar: 'https://avatars.githubusercontent.com/u/2' },
    ],
  )
  show(host)
  const rom = await screen.findByRole('listitem', { name: 'Romuald Brillout' })
  expect(rom.querySelector('img')!.getAttribute('src')).toBe('https://avatars.githubusercontent.com/u/1')
  expect(within(rom).getByText('Romuald Brillout').getAttribute('title')).toBe('git@brillout.com · brillout')
  expect(within(rom).getByText('1 commit')).toBeTruthy()
  // The git host is asked of the project's own emails.
  expect(host.people).toHaveBeenCalledWith('p1', ['git@brillout.com', 's@a.dev', 'new@z.dev'])
  // No account known: the letters.
  const fresh = screen.getByRole('listitem', { name: 'new' })
  expect(fresh.querySelector('img')).toBeNull()
  expect(within(fresh).getByText('NE')).toBeTruthy()
  // A picture that fails to load: the letters.
  const me = screen.getByRole('listitem', { name: 'Suleiman Shahbari' })
  expect(within(me).getByText(did('3 sessions · $1.50 · 2 commits'))).toBeTruthy()
  fireEvent.error(me.querySelector('img')!)
  expect(me.querySelector('img')).toBeNull()
  expect(within(me).getByText('SS')).toBeTruthy()
})

test('a person with two emails on one git host account is one row, with their name, their picture and everything they did', async () => {
  const host = hostWith(
    [person('42+rom@users.noreply.github.com', { runs: 1, cost: 0.24 }), person('git@brillout.com', { name: 'Romuald Brillout', runs: 1, commits: 2 })],
    [
      { email: '42+rom@users.noreply.github.com', login: 'rom', avatar: 'https://avatars.githubusercontent.com/u/42' },
      { email: 'git@brillout.com', login: 'rom', avatar: 'https://avatars.githubusercontent.com/u/42?v=4' },
    ],
  )
  show(host)
  // The card opens on the contributors it remembers: this waits for its own read.
  await screen.findByText(did('2 sessions · $0.24 · 2 commits'))
  const [rom, ...others] = screen.getAllByRole('listitem')
  expect(others).toHaveLength(0)
  expect(rom!.getAttribute('aria-label')).toBe('Romuald Brillout')
  expect(rom!.querySelector('img')).toBeTruthy()
})

test("a person's sessions are counted as the dashboard lists them: a run its record still calls going is not working when the dashboard says it is not", async () => {
  // The records are behind the runs: they say one run, going.
  const host = hostWith(
    [person('s@a.dev', { name: 'Suleiman Shahbari', runs: 1, running: 1, waiting: 0, cost: 0.5, commits: 2 })],
    [],
    [
      // It stopped since, so it is not working.
      { id: 'r1', status: 'stopped', startedAt: NOW, person: 's@a.dev', cost: 0.5 },
      // A run the records do not have yet.
      { id: 'r2', status: 'done', startedAt: NOW, person: 's@a.dev', cost: 1 },
    ],
  )
  show(host)
  const me = await screen.findByRole('listitem', { name: 'Suleiman Shahbari' })
  expect(within(me).getByText(did('2 sessions · $1.50 · 2 commits'))).toBeTruthy()
  expect(within(me).queryByText(/working/)).toBeNull()
  // Only the runs of the days the card counts are asked for: a project keeps hundreds.
  const [[project, wanted]] = vi.mocked(host.agents).mock.calls as [[string, { since: string }]]
  expect(project).toBe('p1')
  expect(Date.now() - Date.parse(wanted.since)).toBeGreaterThanOrEqual(30 * 86_400_000)
  expect(Date.now() - Date.parse(wanted.since)).toBeLessThan(31 * 86_400_000)
})

test('a run the dashboard says is going makes its person working, though no record says so yet', async () => {
  const host = hostWith([person('s@a.dev', { name: 'Suleiman Shahbari', commits: 2 })], [], [{ id: 'r1', status: 'running', startedAt: NOW, person: 's@a.dev' }])
  show(host)
  const me = await screen.findByRole('listitem', { name: 'Suleiman Shahbari' })
  expect(within(me).getByText('working')).toBeTruthy()
})

test('a person with sessions that wait on an answer says so beside the ones working', async () => {
  const host = hostWith(
    [person('s@a.dev', { name: 'Suleiman Shahbari' })],
    [],
    [
      { id: 'r1', status: 'running', startedAt: NOW, person: 's@a.dev' },
      { id: 'r2', status: 'waiting', startedAt: NOW, person: 's@a.dev' },
      { id: 'r3', status: 'waiting', startedAt: NOW, person: 's@a.dev' },
    ],
  )
  show(host)
  const suleiman = await screen.findByRole('listitem', { name: 'Suleiman Shahbari' })
  expect(within(suleiman).getByText('working')).toBeTruthy()
  // In the sidebar's amber for a run that waits: its mark, the hexagon (RunMark).
  expect(within(suleiman).getByText('2 need an answer').querySelector('svg')!.getAttribute('class')).toMatch(/text-warning/)
})

test("each project's people of the last 30 days are read through the server part; a project where it cannot read (the package off there) still counts the runs the dashboard lists, and no commits", async () => {
  const call = vi.fn(async (projectId: string) => (projectId === 'p2' ? { ok: false as const, error: '@openagt/logs is no module of this project' } : { ok: true as const, output: [person('s@a.dev', { name: 'Suleiman Shahbari', commits: 2 })] }))
  const agents = async (projectId: string): Promise<ModuleAgent[]> =>
    projectId === 'p2'
      ? [
          { id: 'r1', status: 'running', startedAt: NOW, person: 'rom@b.dev' },
          { id: 'r2', status: 'done', startedAt: NOW, person: 'rom@b.dev' },
        ]
      : []
  render(
    <ModuleHostContext.Provider value={fakeHost('@openagt/logs', { call, agents, people: async () => [] })}>
      <ContributorsCard
        projects={[
          { id: 'p1', name: 'alpha', remote: 'github.com/me/project' },
          { id: 'p2', name: 'beta', remote: 'github.com/me/project' },
        ]}
      />
    </ModuleHostContext.Provider>,
  )
  expect(await screen.findByText('Suleiman Shahbari')).toBeTruthy()
  const rom = await screen.findByRole('listitem', { name: /rom/ })
  expect(within(rom).getByText(did('2 sessions'))).toBeTruthy()
  expect(within(rom).getByText('working')).toBeTruthy()
  expect(call.mock.calls).toEqual([
    ['p1', 'people', { days: 30 }],
    ['p2', 'people', { days: 30 }],
  ])
})

test("the commits of a person's agent account are in their row, which says how many it made; the account has no row of its own", async () => {
  const host = hostWith(
    [person('git@brillout.com', { name: 'Romuald Brillout', runs: 2, commits: 177 }), person('bot@brillout.com', { name: 'brillout-agent', commits: 237 }), person('s@a.dev', { name: 'Suleiman Shahbari', runs: 1 }), person('bot@a.dev', { name: 'suleimansh-agent', commits: 263 })],
    [
      { email: 'git@brillout.com', login: 'brillout' },
      { email: 'bot@brillout.com', login: 'brillout-agent', agentOf: 'brillout' },
      { email: 's@a.dev', login: 'suleimansh' },
      { email: 'bot@a.dev', login: 'suleimansh-agent', agentOf: 'suleimansh' },
    ],
  )
  show(host)
  const rom = await screen.findByRole('listitem', { name: 'Romuald Brillout' })
  expect(within(rom).getByText(did('2 sessions · 414 commits, 237 by brillout-agent'))).toBeTruthy()
  expect(within(screen.getByRole('listitem', { name: 'Suleiman Shahbari' })).getByText(did('1 session · 263 commits by suleimansh-agent'))).toBeTruthy()
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
})

test('the card says which days it counts, and on Home that it counts every project', async () => {
  const card = (...ids: string[]) => (
    <ModuleHostContext.Provider value={hostWith([person('s@a.dev', { commits: 1 })], [])}>
      <ContributorsCard projects={ids.map(id => ({ id, name: id, remote: 'github.com/me/project' }))} />
    </ModuleHostContext.Provider>
  )
  const { rerender } = render(card('p1'))
  expect(await screen.findByText('Last 30 days')).toBeTruthy()
  rerender(card('p1', 'p2'))
  expect(await screen.findByText('Last 30 days, all projects')).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Contributors' })).toBeTruthy()
})
