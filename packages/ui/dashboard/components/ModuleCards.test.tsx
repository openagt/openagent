import { afterEach, expect, test } from 'vitest'
import { cleanup, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { ProjectSummary } from '../../src/index.js'
import { ModulesContext, mountedOf, type MountedView } from '../lib/use-modules.js'
import { projectLabels } from '@openagt/plugins/browser'
import { ProjectLabelsContext } from '../lib/project-labels.js'
import { OverviewNotices, useModuleCards } from './ModuleCards.js'

afterEach(cleanup)

/** A card of a package's, as the shell mounts it: no notice. */
type MountedCard = Exclude<MountedView<'overview.card'>, { notice: true }>

const projects = [{ id: 'p1', name: 'alpha', path: '/p1' }] as ProjectSummary[]
const card = (pkg: string, id: string, needsYou?: true): MountedCard => ({
  place: 'overview.card',
  package: pkg,
  projects: [],
  computer: true,
  id,
  label: id,
  ...(needsYou ? { needsYou } : {}),
  View: () => <p>{`${pkg} ${id}`}</p>,
})

test('the card of what needs the person is the first that says so, and no other', async () => {
  const views = [card('@x/waiting', 'queue', true), card('@x/other', 'also', true), card('@x/tickets', 'hot')]
  const wrapper = ({ children }: { children: ReactNode }) => <ModulesContext.Provider value={mountedOf({ views: { 'overview.card': views } })}>{children}</ModulesContext.Provider>
  const { result } = renderHook(() => useModuleCards(projects), { wrapper })
  expect(result.current.map(one => [one.id, one.needsYou ?? false])).toEqual([
    ['@x/waiting/queue', true],
    ['@x/other/also', false],
    ['@x/tickets/hot', false],
  ])
  render(<>{result.current.map(one => <div key={one.id}>{one.node}</div>)}</>)
  expect(await screen.findByText('@x/waiting queue')).toBeTruthy()
})

test('until the packages’ code is in, the card of what needs the person the last load drew holds its room; once in, the card takes it', async () => {
  const kept = card('@x/waiting', 'queue', true)
  const mounted = (loaded: boolean, views: MountedView<'overview.card'>[]) => ({ children }: { children: ReactNode }) => <ModulesContext.Provider value={mountedOf({ views: { 'overview.card': views }, loaded })}>{children}</ModulesContext.Provider>
  // A load that drew it keeps where it stands, for the next.
  renderHook(() => useModuleCards(projects), { wrapper: mounted(true, [{ ...kept, order: 5, width: '2/3', minWidth: '1/2' }]) })
  expect(JSON.parse(localStorage.getItem('openagent:needs-you-card')!)).toEqual({ id: '@x/waiting/queue', label: 'queue', order: 5, width: '2/3', minWidth: '1/2' })
  // The next load, before its code is in: its room, first, as wide as it stood.
  const { result } = renderHook(() => useModuleCards(projects), { wrapper: mounted(false, []) })
  expect(result.current.map(one => [one.id, one.order, one.width, one.needsYou, one.holding])).toEqual([['@x/waiting/queue', 5, '2/3', true, true]])
  // Every package in, and none brings it any more: nothing is held, and the next load holds nothing.
  renderHook(() => useModuleCards(projects), { wrapper: mounted(true, []) })
  expect(localStorage.getItem('openagent:needs-you-card')).toBeNull()
  const { result: next } = renderHook(() => useModuleCards(projects), { wrapper: mounted(false, []) })
  expect(next.current).toEqual([])
})

test('a card of every project is given every project on the Overview of all, its package on there or not; with one picked, it is drawn as any card', async () => {
  const two = [...projects, { id: 'p2', name: 'beta', path: '/p2' }] as ProjectSummary[]
  const members: MountedView<'overview.card'> = { place: 'overview.card', package: '@x/logs', projects: ['p1'], id: 'members', label: 'members', showAllProjectsWhenNoneSelected: true, View: ({ projects }) => <p>{`given ${projects.map(project => project.name).join(', ')}`}</p> }
  const hot: MountedView<'overview.card'> = { place: 'overview.card', package: '@x/tickets', projects: ['p1'], id: 'hot', label: 'hot', View: ({ projects }) => <p>{`hot ${projects.map(project => project.name).join(', ')}`}</p> }
  const wrapper = ({ children }: { children: ReactNode }) => <ModulesContext.Provider value={mountedOf({ views: { 'overview.card': [members, hot] } })}>{children}</ModulesContext.Provider>
  const drawn = (shown: ProjectSummary[], all: boolean) => {
    const { result } = renderHook(() => useModuleCards(shown, all), { wrapper })
    render(<>{result.current.map(one => <div key={one.id}>{one.node}</div>)}</>, { wrapper })
  }
  drawn(two, true)
  expect(await screen.findByText('given alpha, beta')).toBeTruthy()
  expect(screen.getByText('hot alpha')).toBeTruthy()
  cleanup()
  drawn(two.slice(1), false)
  expect(screen.queryByText(/given/)).toBeNull()
  expect(screen.queryByText(/hot/)).toBeNull()
})

test('a card shown only when no project is selected is not on the Overview of a project', () => {
  const views = [{ ...card('@x/computer', 'cpu'), showOnlyWhenNoProjectSelected: true as const }, card('@x/tickets', 'hot')]
  const wrapper = ({ children }: { children: ReactNode }) => <ModulesContext.Provider value={mountedOf({ views: { 'overview.card': views } })}>{children}</ModulesContext.Provider>
  const cards = (all: boolean) => renderHook(() => useModuleCards(projects, all), { wrapper }).result.current.map(one => one.id)
  expect(cards(true)).toEqual(['@x/computer/cpu', '@x/tickets/hot'])
  expect(cards(false)).toEqual(['@x/tickets/hot'])
})

test('a card is given each project by the name the dashboard shows: two of one name each say whose they are (#3080)', async () => {
  const two = [
    { id: 'p1', name: 'skills', path: '/p1', remote: 'github.com/brillout/skills' },
    { id: 'p2', name: 'skills', path: '/p2', remote: 'github.com/openagt/skills' },
  ] as ProjectSummary[]
  const hot: MountedView<'overview.card'> = { place: 'overview.card', package: '@x/tickets', projects: ['p1', 'p2'], id: 'hot', label: 'hot', View: ({ projects }) => <p>{projects.map(project => project.name).join(', ')}</p> }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ProjectLabelsContext.Provider value={projectLabels(two)}>
      <ModulesContext.Provider value={mountedOf({ views: { 'overview.card': [hot] } })}>{children}</ModulesContext.Provider>
    </ProjectLabelsContext.Provider>
  )
  const { result } = renderHook(() => useModuleCards(two), { wrapper })
  render(<>{result.current.map(one => <div key={one.id}>{one.node}</div>)}</>, { wrapper })
  expect(await screen.findByText('brillout/skills, openagt/skills')).toBeTruthy()
})

test('a notice is no card of the layout: it is drawn among the notices, in their order, and no card is', async () => {
  const notice = (id: string, order: number): MountedView<'overview.card'> => ({ place: 'overview.card', notice: true, id, order, package: '@x/computer', projects: [], computer: true, View: () => <p>{`notice ${id}`}</p> })
  const wrapper = ({ children }: { children: ReactNode }) => <ModulesContext.Provider value={mountedOf({ views: { 'overview.card': [notice('disk', 10), card('@x/tickets', 'hot'), notice('clock', 20)] } })}>{children}</ModulesContext.Provider>
  const { result } = renderHook(() => useModuleCards(projects), { wrapper })
  expect(result.current.map(one => one.id)).toEqual(['@x/tickets/hot'])
  const { container } = render(<OverviewNotices projects={projects} />, { wrapper })
  await screen.findByText('notice disk')
  expect(container.textContent).toBe('notice disknotice clock')
})
