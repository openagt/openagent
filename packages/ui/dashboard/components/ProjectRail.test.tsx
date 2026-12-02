import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import { TooltipProvider } from './ui/tooltip.js'
import { ProjectRail, waitingByProject } from './ProjectRail.js'

// The projects' rail: Home, a press per project with what waits there, and at its foot Settings and the person.

vi.mock('./PersonMenu.js', () => ({ PersonMenu: () => <button type="button">the person</button> }))
vi.mock('./SidebarProject.js', () => ({ SidebarProject: () => <button type="button">Add a project</button> }))

afterEach(cleanup)

const APP: ProjectSummary = { id: 'app-1', path: '/r/app', name: 'app' }
const SITE: ProjectSummary = { id: 'site-2', path: '/r/my-site', name: 'my-site', errors: [{ id: 'x', title: 'Not syncing' }] }
const item = (projectId: string, under?: string[]): Waiting => ({ projectId, projectName: projectId, kind: 'waiting', module: 'ask', scope: 'run', run: 'r', id: `${projectId}:${under?.join() ?? ''}`, words: 'Needs answer', title: 'A question', since: '2026-11-27T10:00:00.000Z', ...(under ? { under } : {}) }) as Waiting

function renderRail(over: Partial<Parameters<typeof ProjectRail>[0]> = {}) {
  const props = {
    projects: [APP, SITE],
    scope: null,
    pending: false,
    waiting: [] as Waiting[],
    working: false,
    workingIn: new Set<string>(),
    homeHref: '/',
    onHome: vi.fn(),
    projectHref: (id: string) => `/${id}/overview`,
    onProject: vi.fn(),
    onSettings: vi.fn(),
    ...over,
  }
  render(
    <TooltipProvider>
      <ProjectRail {...props} />
    </TooltipProvider>,
  )
  return { ...props, rail: within(screen.getByRole('navigation', { name: 'Projects' })) }
}

describe('ProjectRail', () => {
  test('Home first, then each project by its letters, the one shown lit; a press picks it', () => {
    const { rail, onProject, onHome } = renderRail({ scope: 'app-1' })
    const links = rail.getAllByRole('link')
    expect(links.map(link => link.getAttribute('aria-label'))).toEqual(['Home: every project', 'app', 'my-site'])
    expect(links.slice(1).map(link => link.textContent)).toEqual(['AP', 'MS'])
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual([null, 'page', null])
    expect(links[1]!.getAttribute('href')).toBe('/app-1/overview')
    fireEvent.click(links[2]!)
    fireEvent.click(links[0]!)
    expect(onProject).toHaveBeenCalledWith('site-2')
    expect(onHome).toHaveBeenCalled()
  })

  test('a project with a picture shows it in place of its letters', () => {
    renderRail({ projects: [{ ...APP, logo: 'data:image/png;base64,AAAA', color: '#16a34a' }] })
    expect(screen.getByRole('link', { name: 'app' }).querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,AAAA')
  })

  test('a project says how many things wait on you there, an agent at work, and what is wrong with it', () => {
    const { rail } = renderRail({ waiting: [item('app-1'), item('app-1'), item('__sessions__', ['app-1', 'site-2'])], workingIn: new Set(['site-2']) })
    expect(rail.getByRole('link', { name: 'app, 3 waiting on you' }).textContent).toBe('AP3')
    const site = rail.getByRole('link', { name: 'my-site, 1 waiting on you, an agent is working' })
    expect(site.querySelector('.bg-danger')).not.toBeNull()
  })

  test('Home is lit when every project shows, and nothing while the address names a project not read yet', () => {
    renderRail()
    expect(screen.getByRole('link', { name: 'Home: every project' }).getAttribute('aria-current')).toBe('page')
    cleanup()
    renderRail({ pending: true })
    expect(screen.getAllByRole('link').filter(link => link.getAttribute('aria-current'))).toEqual([])
  })

  test("at the foot, first, the pages that are about OpenAgent, each a link; the one shown is filled, with no bar, and no project is lit while it shows", () => {
    const { rail, onPage } = renderRail({ scope: 'app-1', pages: [{ segment: 'discover', label: 'Discover' }], activePage: 'discover', pageHref: segment => `/app/${segment}`, onPage: vi.fn() })
    const discover = rail.getByRole('link', { name: 'Discover' })
    expect([discover.getAttribute('href'), discover.getAttribute('aria-current')]).toEqual(['/app/discover', 'page'])
    expect(discover.compareDocumentPosition(rail.getByRole('button', { name: 'Search' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // No project's either: the page is OpenAgent's.
    const bar = (press: HTMLElement) => press.querySelector('.h-10.opacity-100') !== null
    expect([bar(rail.getByRole('link', { name: 'app' })), bar(discover), rail.getByRole('link', { name: 'app' }).getAttribute('aria-current')]).toEqual([false, false, null])
    fireEvent.click(discover)
    expect(onPage).toHaveBeenCalledWith('discover')
    cleanup()
    const settings = renderRail({ scope: 'app-1', settingsShown: true, pages: [{ segment: 'discover', label: 'Discover' }], activePage: 'discover' })
    expect(settings.rail.getByRole('button', { name: 'Settings' }).querySelector('.w-1')).toBeNull()
    expect(settings.rail.getByRole('link', { name: 'Discover' }).getAttribute('aria-current')).toBeNull()
  })

  test('Add a project under the projects; at the foot Search, Settings and the person: Settings opens a project\'s own on its pages', () => {
    const { rail, onSettings } = renderRail({ scope: 'app-1' })
    expect(rail.getByRole('button', { name: 'Add a project' })).toBeTruthy()
    expect(rail.getAllByRole('button').slice(-3).map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Search', 'Settings', 'the person'])
    fireEvent.click(rail.getByRole('button', { name: 'Settings' }))
    expect(onSettings).toHaveBeenCalledWith('project')
    cleanup()
    const home = renderRail()
    fireEvent.click(home.rail.getByRole('button', { name: 'Settings' }))
    expect(home.onSettings).toHaveBeenCalledWith(undefined)
  })
})

test('what waits counts in its project and in each it is listed under, once', () => {
  expect([...waitingByProject([item('a'), item('a', ['a', 'b'])])]).toEqual([
    ['a', 2],
    ['b', 1],
  ])
})
