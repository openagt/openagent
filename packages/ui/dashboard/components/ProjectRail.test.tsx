import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import { TooltipProvider } from './ui/tooltip.js'
import { ProjectRail, waitingByProject, workingInProjects } from './ProjectRail.js'
import type { Attention } from '@openagt/hooks'
import { UpdateNoticeContext, type UpdateNotice } from '../lib/update-notice.js'
import { ModulesContext, mountedOf } from '../lib/use-modules.js'
import type { UiRailPressProps } from '../module/index.js'
import { Bug } from 'lucide-react'

// The projects' rail: Home, a press per project with what waits there, and at its foot Settings and the person.

vi.mock('./PersonMenu.js', () => ({ PersonMenu: () => <button type="button">the person</button> }))
vi.mock('../rpc/update.js', () => ({ updateChanges: vi.fn(async () => []) }))
vi.mock('./SidebarProject.js', () => ({ SidebarProject: ({ onAdded }: { onAdded: (projectId: string) => void }) => <button type="button" onClick={() => onAdded('new-3')}>Add a project</button> }))

afterEach(cleanup)

const APP: ProjectSummary = { id: 'app-1', path: '/r/app', addedAt: '2026-01-01T00:00:00.000Z', name: 'app' }
const SITE: ProjectSummary = { id: 'site-2', path: '/r/my-site', addedAt: '2026-01-01T00:00:00.000Z', name: 'my-site', errors: [{ id: 'x', title: 'Not syncing' }] }
const item = (projectId: string, under?: string[]): Waiting => ({ projectId, projectName: projectId, kind: 'waiting', module: 'ask', scope: 'run', run: 'r', id: `${projectId}:${under?.join() ?? ''}`, words: 'Needs answer', title: 'A question', since: '2026-11-27T10:00:00.000Z', ...(under ? { under } : {}) }) as Waiting

function renderRail(over: Partial<Parameters<typeof ProjectRail>[0]> = {}) {
  const props = {
    projects: [APP, SITE],
    scope: null,
    pending: false,
    waiting: [] as Waiting[],
    workingIn: new Set<string>(),
    homeHref: '/',
    onHome: vi.fn(),
    projectHref: (id: string) => `/${id}`,
    onProject: vi.fn(),
    onAdded: vi.fn(),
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
    const links = rail.getAllByRole('link').slice(0, -1)
    expect(links.map(link => link.getAttribute('aria-label'))).toEqual(['Home: every project', 'app', 'my-site'])
    expect(links.slice(1).map(link => link.textContent)).toEqual(['AP', 'MS'])
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual([null, 'page', null])
    expect(links[1]!.getAttribute('href')).toBe('/app-1')
    fireEvent.click(links[2]!)
    fireEvent.click(links[0]!)
    expect(onProject).toHaveBeenCalledWith('site-2')
    expect(onHome).toHaveBeenCalled()
  })

  test('a project added from the rail is not picked as a press is, which keeps the page: its own page is asked for (#3086)', () => {
    const { rail, onProject, onAdded } = renderRail()
    fireEvent.click(rail.getByRole('button', { name: 'Add a project' }))
    expect(onAdded).toHaveBeenCalledWith('new-3')
    expect(onProject).not.toHaveBeenCalled()
  })

  test('a project with a picture shows it in place of its letters', () => {
    renderRail({ projects: [{ ...APP, logo: 'data:image/png;base64,AAAA', color: '#16a34a' }] })
    expect(screen.getByRole('link', { name: 'app' }).querySelector('img')!.getAttribute('src')).toBe('data:image/png;base64,AAAA')
  })

  test('a project says how many things wait on you there, an agent at work, and what is wrong with it', () => {
    const { rail } = renderRail({ waiting: [item('app-1'), item('app-1'), item('__sessions__', ['app-1', 'site-2'])], workingIn: new Set(['site-2']) })
    expect(rail.getByRole('link', { name: 'app, 3 waiting on human' }).textContent).toBe('AP3')
    const site = rail.getByRole('link', { name: 'my-site, 1 waiting on human, an agent is working' })
    expect(site.querySelector('.bg-danger')).not.toBeNull()
  })

  test('Home is lit when every project shows, and nothing while the address names a project not read yet', () => {
    renderRail()
    expect(screen.getByRole('link', { name: 'Home: every project' }).getAttribute('aria-current')).toBe('page')
    cleanup()
    renderRail({ pending: true })
    expect(screen.getAllByRole('link').filter(link => link.getAttribute('aria-current'))).toEqual([])
  })

  test('Home is a house, with no mark of its own while an agent works: the project it works in has a blue hexagon on its corner, pulsing', () => {
    const { rail } = renderRail({ workingIn: new Set(['app-1', 'site-2']) })
    const home = rail.getByRole('link', { name: 'Home: every project' })
    expect([home.querySelector('svg.lucide-house') !== null, home.querySelector('.h-2.opacity-100') !== null]).toEqual([true, false])
    expect(document.querySelector('[data-working] svg')!.getAttribute('class')).toMatch(/animate-pulse.*text-info/)
    // The project's mark is the working hexagon on its corner, not the bar, which is the pointer's and the picked one's.
    // A fault to fix takes the corner first: my-site's red dot.
    const corner = (name: RegExp) => {
      const press = rail.getByRole('link', { name })
      return [press.querySelector('[data-working] svg') !== null, press.querySelector('.bg-danger') !== null, press.querySelector('.h-2.opacity-100') !== null]
    }
    expect([corner(/^app, an agent is working/), corner(/^my-site, an agent is working/)]).toEqual([[true, false, false], [false, true, false]])
  })

  test('beside a hidden sidebar its presses say where the pointer is, and have no tooltips: the column out over the page names them', async () => {
    const onPoint = vi.fn()
    const onPointSettings = vi.fn()
    const { rail } = renderRail({ scope: 'app-1', tips: false, onPoint, onPointSettings })
    fireEvent.pointerEnter(rail.getByRole('link', { name: 'my-site' }))
    fireEvent.pointerEnter(rail.getByRole('link', { name: 'Home: every project' }))
    fireEvent.pointerEnter(rail.getByRole('link', { name: 'Settings' }))
    expect([onPoint.mock.calls, onPointSettings.mock.calls.length]).toEqual([[['site-2'], [null]], 1])
    fireEvent.focus(rail.getByRole('link', { name: 'my-site' }))
    fireEvent.focus(rail.getByRole('button', { name: 'Search' }))
    await new Promise(done => setTimeout(done, 700))
    expect(screen.queryByRole('tooltip')).toBeNull()
    cleanup()
    // With the sidebar shown, they have.
    const shown = renderRail({ scope: 'app-1' })
    fireEvent.focus(shown.rail.getByRole('link', { name: 'my-site' }))
    expect((await screen.findByRole('tooltip')).textContent).toBe('my-site')
  })

  test('Settings shown, no project is lit and its press has no bar: it is no project\'s', () => {
    const { rail } = renderRail({ scope: 'app-1', settingsShown: true })
    expect([rail.getByRole('link', { name: 'app' }).getAttribute('aria-current'), rail.getByRole('link', { name: 'Settings' }).getAttribute('aria-current')]).toEqual([null, 'page'])
    expect(rail.getByRole('link', { name: 'Settings' }).querySelector('.w-1')).toBeNull()
  })

  test('Add a project between Home and the projects; at the foot Search, Settings and the person: Settings opens a project\'s own on its pages', () => {
    const { onSettings, rail } = renderRail({ scope: 'app-1' })
    const top = [...screen.getByRole('navigation', { name: 'Projects' }).querySelectorAll('a, button')].slice(0, 4)
    expect(top.map(press => press.getAttribute('aria-label') ?? press.textContent)).toEqual(['Home: every project', 'Add a project', 'app', 'my-site'])
    const foot = [...screen.getByRole('navigation', { name: 'Projects' }).querySelectorAll('a, button')].slice(-3)
    expect(foot.map(press => press.getAttribute('aria-label') ?? press.textContent)).toEqual(['Search', 'Settings', 'the person'])
    fireEvent.click(rail.getByRole('link', { name: 'Settings' }))
    expect(onSettings).toHaveBeenCalledWith('project', 'app-1')
    cleanup()
    const home = renderRail()
    fireEvent.click(home.rail.getByRole('link', { name: 'Settings' }))
    expect(home.onSettings).toHaveBeenCalledWith()
  })

  test("the gear is a link to where it goes: Settings, on a project's pages its own; a Ctrl+click or a ⌘+click is the browser's, a new tab", () => {
    const { rail, onSettings } = renderRail({ scope: 'app-1' })
    const gear = rail.getByRole('link', { name: 'Settings' })
    expect(gear.getAttribute('href')).toBe('/settings/project/app-1')
    expect(fireEvent.click(gear, { ctrlKey: true })).toBe(true)
    expect(fireEvent.click(gear, { metaKey: true })).toBe(true)
    expect(onSettings).not.toHaveBeenCalled()
    expect(fireEvent.click(gear)).toBe(false)
    expect(onSettings).toHaveBeenCalledWith('project', 'app-1')
    cleanup()
    expect(renderRail().rail.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings')
  })
})

test('what waits counts in its project and in each it is listed under, once', () => {
  expect([...waitingByProject([item('a'), item('a', ['a', 'b'])])]).toEqual([
    ['a', 2],
    ['b', 1],
  ])
})

test('an agent is at work in its project, and a session with no project in each it is listed under', () => {
  const at = (projectId: string, under?: string[]) => ({ projectId, projectName: '', agentId: 'r', status: 'running' as const, startedAt: '2026-12-08T06:57:33.947Z', ...(under ? { under: under.map(id => ({ id, name: id })) } : {}) })
  expect([...workingInProjects([at('a'), at('session', ['vike', 'b'])])].sort()).toEqual(['a', 'b', 'session', 'vike'])
})

describe("ProjectRail's presses of modules (`rail.press`)", () => {
  // What the press opens says what it was given: open or not, and the press it is drawn beside.
  function Report({ open, onClose, opener }: UiRailPressProps) {
    return open ? (
      <div role="dialog" aria-label="Report">
        beside {opener.current?.getAttribute('aria-label')}
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    ) : (
      <span>draft kept</span>
    )
  }
  const press = (id: string, label: string) => ({ place: 'rail.press' as const, id, label, icon: Bug, View: Report, package: `@acme/${id}`, projects: [], computer: true as const })

  function renderWithPresses(presses: ReturnType<typeof press>[]) {
    render(
      <ModulesContext.Provider value={mountedOf({ views: { 'rail.press': presses } })}>
        <TooltipProvider>
          <ProjectRail projects={[APP]} scope={null} pending={false} waiting={[]} workingIn={new Set()} homeHref="/" onHome={vi.fn()} projectHref={id => `/${id}`} onProject={vi.fn()} onAdded={vi.fn()} onSettings={vi.fn()} />
        </TooltipProvider>
      </ModulesContext.Provider>,
    )
    return within(screen.getByRole('navigation', { name: 'Projects' }))
  }

  test('over Search and Settings, each its icon, named by its label; each view mounted, closed, until pressed', () => {
    const rail = renderWithPresses([press('report-bug', 'Report a bug'), press('notes', 'Notes')])
    expect(rail.getAllByRole('button').slice(-4).map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual(['Report a bug', 'Notes', 'Search', 'the person'])
    expect(rail.getByRole('link', { name: 'Settings' })).toBeTruthy()
    expect(rail.getByRole('button', { name: 'Report a bug' }).querySelector('svg.lucide-bug')).not.toBeNull()
    expect(rail.getAllByText('draft kept')).toHaveLength(2)
  })

  test('pressed, it opens its view beside it, lit; pressed again, or closed by the view, it closes, the view still mounted', () => {
    const rail = renderWithPresses([press('report-bug', 'Report a bug')])
    const button = rail.getByRole('button', { name: 'Report a bug' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(button.getAttribute('aria-current')).toBeNull()
    expect(rail.getByRole('dialog', { name: 'Report' }).textContent).toContain('beside Report a bug')
    fireEvent.click(button)
    expect(rail.queryByRole('dialog')).toBeNull()
    expect(rail.getByText('draft kept')).toBeTruthy()
    fireEvent.click(button)
    fireEvent.click(rail.getByRole('button', { name: 'Cancel' }))
    expect([rail.queryByRole('dialog'), button.getAttribute('aria-expanded')]).toEqual([null, 'false'])
  })
})

describe("ProjectRail's Settings gear and an update of OpenAgent", () => {
  const withNotice = (notice: UpdateNotice, onSettings = vi.fn()) =>
    render(
      <UpdateNoticeContext.Provider value={notice}>
        <TooltipProvider>
          <ProjectRail projects={[]} scope={null} pending={false} waiting={[]} workingIn={new Set()} homeHref="/" onHome={vi.fn()} projectHref={id => `/${id}`} onProject={vi.fn()} onAdded={vi.fn()} onSettings={onSettings} />
        </TooltipProvider>
      </UpdateNoticeContext.Provider>,
    )

  test('no update: the gear alone', () => {
    withNotice({ updating: false, see: () => {}, others: [] })
    const gear = screen.getByRole('link', { name: 'Settings' })
    expect(gear.querySelector('[data-update-mark]')).toBeNull()
  })

  test('while OpenAgent updates, a blue badge with an up arrow that bobs; its hover says the sessions are paused and go on', async () => {
    withNotice({ updating: true, see: () => {}, others: [] })
    const gear = screen.getByRole('link', { name: 'Settings, Updating OpenAgent' })
    const badge = gear.querySelector('[data-update-mark="updating"]')!
    expect(badge.classList.contains('update-bob')).toBe(true)
    expect(badge.classList.contains('bg-info')).toBe(true)
    expect(badge.querySelector('svg')).toBeTruthy()
    fireEvent.focus(gear)
    const tip = await screen.findByRole('tooltip')
    expect(tip.textContent).toBe('Updating OpenAgent' + 'The sessions are paused and go on by themselves.')
  })

  test('while an update of OpenAgent is out, the still blue dot; its hover says it: the one place it shows', async () => {
    withNotice({ updating: false, out: 'OpenAgent 0.69.7 is out', see: () => {}, others: [] })
    const gear = screen.getByRole('link', { name: 'Settings, OpenAgent 0.69.7 is out' })
    expect(gear.querySelector('[data-update-mark="updated"]')).toBeTruthy()
    fireEvent.focus(gear)
    expect((await screen.findByRole('tooltip')).textContent).toBe('OpenAgent 0.69.7 is out')
  })

  test('after, a still blue dot; its hover says the commit, and What changed lists what the update brought, each by its hash and its place under main', async () => {
    const { updateChanges } = await import('../rpc/update.js')
    vi.mocked(updateChanges).mockResolvedValueOnce([{ id: 'f8c9db516590c68ca548d5fc22b003349a238f92', name: 'main', title: 'A picked project links its own settings (#2641)', url: 'https://github.com/openagt/openagent/pull/2641', commitUrl: 'https://github.com/openagt/openagent/commit/f8c9db516590c68ca548d5fc22b003349a238f92' }])
    withNotice({ updating: false, updated: { from: 'b429fa098393e8369e5735ae3f767d8c0a063027', to: 'f8c9db516590c68ca548d5fc22b003349a238f92' }, see: () => {}, others: [] })
    const gear = screen.getByRole('link', { name: 'Settings, OpenAgent updated to f8c9db5' })
    const dot = gear.querySelector('[data-update-mark="updated"]')!
    expect(dot.classList.contains('update-bob')).toBe(false)
    expect(dot.classList.contains('bg-info')).toBe(true)
    fireEvent.focus(gear)
    const tip = await screen.findByRole('tooltip')
    expect(within(tip).getByText('OpenAgent updated to f8c9db5')).toBeTruthy()
    fireEvent.click(within(tip).getByRole('button', { name: 'What changed' }))
    const list = await within(tip).findByRole('list', { name: 'What changed' })
    expect(vi.mocked(updateChanges)).toHaveBeenCalledWith('b429fa098393e8369e5735ae3f767d8c0a063027', 'f8c9db516590c68ca548d5fc22b003349a238f92')
    expect(within(list).getByRole('link', { name: 'A picked project links its own settings (#2641)' }).getAttribute('href')).toBe('https://github.com/openagt/openagent/pull/2641')
    expect(within(list).getByRole('link', { name: 'f8c9db5' }).getAttribute('href')).toBe('https://github.com/openagt/openagent/commit/f8c9db516590c68ca548d5fc22b003349a238f92')
    expect(within(list).getByText('main')).toBeTruthy()
  })

  const codex = (updating: boolean): Attention => ({ kind: 'note', scope: 'computer', id: 'update:codex', words: updating ? 'Updating Codex…' : 'Codex 0.172.0 is out', update: updating ? { updating: true } : {}, fix: { label: 'Settings › Updates', settings: 'updates' }, module: 'agent-driver' })

  test("a coding agent's newer version is the gear's too: the dot, its hover line opening Settings › Updates; installing, the badge", async () => {
    const onSettings = vi.fn()
    const { unmount } = withNotice({ updating: false, see: () => {}, others: [codex(false)] }, onSettings)
    const gear = screen.getByRole('link', { name: 'Settings, Codex 0.172.0 is out' })
    expect(gear.querySelector('[data-update-mark="updated"]')).toBeTruthy()
    fireEvent.focus(gear)
    const tip = await screen.findByRole('tooltip')
    const line = within(tip).getByRole('link', { name: 'Codex 0.172.0 is out' })
    expect(line.getAttribute('href')).toBe('/settings/updates')
    fireEvent.click(line)
    expect(onSettings).toHaveBeenCalledWith('updates')
    unmount()
    withNotice({ updating: false, see: () => {}, others: [codex(true)] })
    expect(screen.getByRole('link', { name: 'Settings, Updating Codex…' }).querySelector('[data-update-mark="updating"]')).toBeTruthy()
  })

  test("with OpenAgent's update not seen and an agent's out, the gear says both, OpenAgent's first", async () => {
    withNotice({ updating: false, updated: { from: 'b429fa098393e8369e5735ae3f767d8c0a063027', to: 'f8c9db516590c68ca548d5fc22b003349a238f92' }, see: () => {}, others: [codex(false)] })
    const gear = screen.getByRole('link', { name: 'Settings, OpenAgent updated to f8c9db5, Codex 0.172.0 is out' })
    expect(gear.querySelectorAll('[data-update-mark]')).toHaveLength(1)
  })
})
