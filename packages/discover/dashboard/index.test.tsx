import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult, type UiProject } from '@openagt/ui/module'
import { fakeHost, mountedOf, NO_MODULES, renderWithHost, ShellProjectsContext, type MountedModules } from '@openagt/ui/module/testing'
import { TIPS, type Seen, type TipId } from '../src/seen.js'
import { DiscoverCard } from './DiscoverCard.js'
import { DiscoverPage } from './DiscoverPage.js'
import discover from './index.js'

const shop: UiProject = { id: 'p1', name: 'shop' }

// The package's server part as a test answers it: what the person has seen.
let seen: Seen
const callComputer = vi.fn(async (name: string, input: object): Promise<ModuleCallResult> => {
  if (name === 'openTip') seen = { ...seen, opened: [...seen.opened, (input as { tip: TipId }).tip] }
  if (name === 'visitPage') seen = { ...seen, visited: true }
  return { ok: true, output: seen }
})

let host: ReturnType<typeof fakeHost>
const render = (ui: React.ReactElement, { modules = NO_MODULES, projects = [shop] }: { modules?: MountedModules; projects?: UiProject[] } = {}) => {
  host = fakeHost('@openagt/discover', { callComputer })
  return renderWithHost(<ShellProjectsContext.Provider value={projects as never}>{ui}</ShellProjectsContext.Provider>, host, modules)
}
const rows = () => within(screen.getByRole('region', { name: 'Discover' })).getAllByRole('listitem').map(row => within(row).getByRole('link').textContent)
const lit = () => screen.getByRole('list').classList.contains('discover-light')

beforeEach(() => {
  seen = { opened: [], visited: false }
  forgetRemembered()
  localStorage.clear()
  callComputer.mockClear()
})
afterEach(cleanup)

test('the module adds one page, on the projects\' rail, and one card of the Overview, a third wide, right before the queue', () => {
  const views = discover.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['app.page discover', 'overview.card tips'])
  expect(views[0]?.place === 'app.page' && views[0].rail).toBe(true)
  expect(views[1]?.place === 'overview.card' && [views[1].width, views[1].order]).toEqual(['1/3', 8])
})

describe('the card', () => {
  test('shows the next three tips, says how many are new, and leads to the page of them all', async () => {
    render(<DiscoverCard projects={[shop]} />)
    await waitFor(() => expect(rows()).toEqual(['Team mode', 'GitHub account for agents', 'Agent profiles']))
    expect(screen.getByRole('heading', { name: 'Discover 8 new' })).toBeTruthy()
    const all = screen.getByRole('link', { name: 'All 8' })
    expect(all.getAttribute('href')).toBe('/discover')
    fireEvent.click(all)
    expect(host.openPage).toHaveBeenCalledWith('discover')
  })

  test('a tip goes right to its place, is kept as opened, and the next one takes its room; from then on no light goes over the card', async () => {
    render(<DiscoverCard projects={[shop]} />)
    const team = await screen.findByRole('link', { name: 'Team mode' })
    expect(lit()).toBe(true)
    fireEvent.click(team)
    expect(host.openSettings).toHaveBeenCalledWith('team', undefined)
    expect(callComputer).toHaveBeenCalledWith('openTip', { tip: 'team' })
    await waitFor(() => expect(rows()).toEqual(['GitHub account for agents', 'Agent profiles', 'Plugins']))
    expect(screen.getByRole('heading', { name: 'Discover 7 new' })).toBeTruthy()
    expect(lit()).toBe(false)
  })

  test('no light goes over it once the page was opened', async () => {
    seen = { opened: [], visited: true }
    render(<DiscoverCard projects={[shop]} />)
    await screen.findByRole('link', { name: 'Team mode' })
    expect(lit()).toBe(false)
  })

  test('it is gone once every tip is opened', async () => {
    seen = { opened: TIPS.filter(tip => tip !== 'hooks'), visited: true }
    render(<DiscoverCard projects={[shop]} />)
    const guide = await screen.findByRole('link', { name: 'Hooks API' })
    expect([guide.getAttribute('target'), guide.getAttribute('href')]).toEqual(['_blank', 'https://github.com/openagt/openagent/tree/main/packages/hooks#readme'])
    fireEvent.click(guide)
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
  })

  test('with no project yet, the tip about a project’s repos is left out', async () => {
    render(<DiscoverCard projects={[]} />, { projects: [] })
    expect(await screen.findByRole('heading', { name: 'Discover 7 new' })).toBeTruthy()
  })
})

describe('the page', () => {
  test('lists every tip; what a person opened says so, and opening the page is kept once', async () => {
    seen = { opened: ['team'], visited: false }
    render(<DiscoverPage projects={[]} projectId={null} path={[]} />)
    const tip = (name: string) => within(screen.getByRole('listitem', { name }))
    expect((await screen.findAllByRole('listitem')).length).toBe(8)
    expect(tip('Team mode').getByText('Opened')).toBeTruthy()
    expect(tip('Plugins').getByRole('img', { name: 'Not opened yet' })).toBeTruthy()
    expect(screen.getByText('What OpenAgent can do that is easy to miss. 7 you have not opened yet.')).toBeTruthy()
    await waitFor(() => expect(callComputer.mock.calls.filter(([name]) => name === 'visitPage')).toHaveLength(1))
    fireEvent.click(tip('Several repos in one project').getByRole('link', { name: 'Pick repos' }))
    expect(host.openSettings).toHaveBeenCalledWith('project', 'p1')
    expect(await tip('Several repos in one project').findByText('Opened')).toBeTruthy()
  })

  test('a tip about a plugin that is off leads to its switch; on, to what it brings', async () => {
    const view = render(<DiscoverPage projects={[]} projectId={null} path={[]} />)
    const press = (name: string) => within(screen.getByRole('listitem', { name })).getByRole('link')
    await screen.findByRole('listitem', { name: 'Automations' })
    fireEvent.click(press('Automations'))
    expect(press('Browser notifications').textContent).toBe('Switch on')
    expect(host.openSettings).toHaveBeenCalledWith('all-plugins', undefined)
    view.unmount()

    const modules = mountedOf({
      views: {
        'app.page': [{ place: 'app.page', id: 'automations', label: 'Automations', View: () => null, package: '@openagt/scheduled-agents', projects: ['p1'] }],
        'settings.section': [{ place: 'settings.section', id: 'notifications', title: 'Notifications', icon: () => null, View: () => null, package: '@openagt/notifications-browser', projects: [], computer: true }],
      },
    })
    render(<DiscoverPage projects={[]} projectId="p1" path={[]} />, { modules })
    await screen.findByRole('listitem', { name: 'Automations' })
    fireEvent.click(press('Automations'))
    expect(host.openPage).toHaveBeenCalledWith('automations')
    fireEvent.click(press('Browser notifications'))
    expect(host.openSettings).toHaveBeenCalledWith('notifications', undefined)
  })
})
