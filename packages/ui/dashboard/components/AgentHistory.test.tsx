import type { ReactElement } from 'react'
import type { AgentMeta, ProjectSummary, Waiting } from '../../src/index.js'
import type { ColumnSessions } from '../lib/sessions.js'
import { inPlace } from '@openagt/util-ui-elements'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SidebarProvider } from './ui/sidebar.js'
import { phoneScreen } from '../test-utils.js'
import { PagesBar } from './PhoneBar.js'

// AgentHistory pulls in AddProjectPanel, which imports the projects RPC stubs; stub them so
// nothing fetches a daemon that is not there. Import AgentHistory after the mock is in place.
// Resolves to an empty list: AddProjectPanel (reachable from the rail) reads projects on demand.
const onProjects = vi.hoisted(() => vi.fn(() => Promise.resolve([])))
const sendAddProject = vi.hoisted(() => vi.fn())
const sendPickProjectDirectory = vi.hoisted(() => vi.fn())
// The project picker at the top reads the repos on this computer: none here.
const onRepos = vi.hoisted(() => vi.fn(() => Promise.resolve({ repos: [] })))
vi.mock('../rpc/projects.js', () => ({ onProjects, sendAddProject, sendPickProjectDirectory, onRepos, sendAddRepoFolder: vi.fn(), onCloneTarget: vi.fn(), sendAddProjectFromAddress: vi.fn() }))
// The rail also carries the person's menu at its foot (#772 follow-up). Its theme row pulls the
// preferences into jsdom, which this suite deliberately avoids. It is about the agents list, not
// the menu (each has its own suite), so stub it out, and the person is a name.
vi.mock('./ThemeSubmenu.js', () => ({ ThemeSubmenu: () => null }))
vi.mock('../rpc/person.js', () => ({ onPerson: async () => ({ name: 'Ada Lovelace' }) }))

// The project's menu opens its folder and its editor.
const sendOpenInApp = vi.hoisted(() => vi.fn(async () => ({ ok: true as const })))
vi.mock('../rpc/control.js', async importOriginal => ({ ...(await importOriginal<object>()), sendOpenInApp }))

const { AgentHistory } = await import('./AgentHistory.js')
const { useSessions } = await import('../lib/sessions.js')
const { useModuleHost } = await import('../module/index.js')
const { ModulesContext, mountedOf } = await import('../lib/use-modules.js')
type MountedAction<P extends import('@openagt/hooks/ui').ActionPlace> = import('../lib/use-modules.js').MountedAction<P>
const { forgetRemembered } = await import('../lib/use-async.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

function agent(over: Partial<AgentMeta> = {}): AgentMeta {
  return {
    status: 'running',
    id: 'run-1',
    startedAt: '2026-07-19T16:05:44.756Z',
    promptedAt: '2026-07-19T16:05:44.756Z',
    updatedAt: '2026-07-19T16:06:21.000Z',
    intent: "replace 'Hello, world!' with 'Welcome!'",
    ...over,
  }
}

/** The sessions the shell read: the project `scope`'s, or every project's. */
const read = (scope: string | null, ...agents: AgentMeta[]): ColumnSessions => ({ projectId: scope, sessions: agents.map(one => ({ projectId: scope ?? 'p1', projectName: '', agent: one })), state: 'fresh', reach: Infinity, readTo: () => {}, deleted: () => {} })

/** The module's list of sessions, stood in for (the logs module's, tested there): a row each, and the one of the session just started. */
function SessionList() {
  const { sessions, open, starting } = useSessions()
  const { agentHref, openAgent } = useModuleHost()
  return (
    <div data-testid="sessions">
      {starting && (
        <button type="button" data-stand-in aria-current={starting.open ? 'page' : undefined}>
          {starting.intent}
        </button>
      )}
      {sessions.map(({ projectId, agent }) => (
        <a key={agent.id} href={agentHref(projectId, agent.id)} aria-current={open?.agentId === agent.id ? 'page' : undefined} onClick={inPlace(() => openAgent(projectId, agent.id))}>
          {agent.intent}
        </a>
      ))}
    </div>
  )
}
/** That module, on in p1 and in no project of p2's. */
const LISTS = mountedOf({ views: { 'app.sidebar': [{ place: 'app.sidebar', id: 'sessions', View: SessionList, package: '@openagt/logs', projects: ['p1'], sessions: true }] } })

// AgentHistory renders the shadcn <Sidebar>, which reads SidebarProvider context; wrap every render.
const inShell = (ui: ReactElement, modules = LISTS) => (
  <ModulesContext.Provider value={modules}>
    <SidebarProvider>{ui}</SidebarProvider>
  </ModulesContext.Provider>
)
const renderRail = (ui: ReactElement, modules = LISTS) => render(inShell(ui, modules))

describe('the list of sessions, a module\'s (`app.sidebar`)', () => {
  test('is drawn under the pages where the module is on, given the sessions read and where the person is; a press on a row goes there', () => {
    const onOpenSession = vi.fn()
    renderRail(<AgentHistory projectId="p1" scope="p1" sessions={read('p1', agent(), agent({ id: 'run-2', intent: 'another' }))} selectedAgentId="run-2" onOpenSession={onOpenSession} hrefOf={route => `/${route.projectId}/${route.agentId}`} />)
    const row = screen.getByRole('link', { name: 'another' })
    expect([row.getAttribute('href'), row.getAttribute('aria-current')]).toEqual(['/p1/run-2', 'page'])
    fireEvent.click(row)
    expect(onOpenSession).toHaveBeenCalledWith('p1', 'run-2')
  })

  test('in a project where the module is off the sidebar lists no session; with every project shown it lists them, whichever have it', () => {
    renderRail(<AgentHistory projectId={null} scope="p2" sessions={read('p2', agent())} selectedAgentId={null} />)
    expect(screen.getByRole('link', { name: 'Overview' })).toBeTruthy()
    expect(screen.queryByTestId('sessions')).toBeNull()
    cleanup()
    renderRail(<AgentHistory projectId={null} sessions={read(null, agent())} selectedAgentId={null} />)
    expect(screen.getByTestId('sessions')).toBeTruthy()
  })

  test("while the modules are on their way its room is held, and none of it is left once no module has one", () => {
    const rail = <AgentHistory projectId={null} sessions={read(null, agent())} selectedAgentId={null} />
    const { rerender } = renderRail(rail, mountedOf({ loaded: false }))
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    rerender(inShell(rail, mountedOf()))
    expect(screen.queryByTestId('sessions')).toBeNull()
  })

  test('what waits on the person is no part of the sidebar: the Overview row carries its count', () => {
    const asks = (n: number): Waiting => ({ projectId: 'p1', projectName: 'p1', kind: 'waiting', module: 'ask', scope: 'run', run: `r${n}`, id: `r${n}:q`, words: 'Needs answer', title: `Run ${n}`, mark: 'question' })
    renderRail(<AgentHistory projectId={null} sessions={read(null)} selectedAgentId={null} waiting={[1, 2, 3].map(asks)} />)
    expect(screen.getByRole('link', { name: /^Overview/ }).textContent).toBe('Overview3')
    expect([screen.queryByText('Waiting on human'), screen.queryByText('Run 1')]).toEqual([null, null])
  })

  test("everything under the column's head is one scroll: the pages and the list", () => {
    renderRail(<AgentHistory projectId="p1" scope="p1" sessions={read('p1', agent())} selectedAgentId={null} />)
    const viewport = document.querySelector<HTMLElement>('[data-slot="sidebar-content"] [data-slot="scroll-area-viewport"]')!
    for (const name of [/^New agent session/, /^Overview/, /Welcome/]) expect(viewport.contains(screen.getByRole('link', { name }))).toBe(true)
    // The column's head, with the project's name, and the projects' rail stay out of it.
    for (const outside of ['[data-slot="sidebar-header"]', 'nav[aria-label="Projects"]']) expect(viewport.contains(document.querySelector(outside)!)).toBe(false)
  })

  test('a nav item is a link to its page: a plain click goes there in place, a click of the middle button is the browser\'s, for a new tab', () => {
    const onPage = vi.fn()
    renderRail(<AgentHistory projectId="p1" scope="p1" sessions={read('p1')} selectedAgentId={null} pages={[{ segment: 'logs', label: 'Logs' }]} onPage={onPage} hrefOf={route => `/${route.scope}/${route.page}`} />)
    const logs = screen.getByRole('link', { name: 'Logs' })
    expect(logs.getAttribute('href')).toBe('/p1/logs')
    expect(fireEvent.click(logs, { button: 1 })).toBe(true)
    expect(onPage).not.toHaveBeenCalled()
    expect(fireEvent.click(logs)).toBe(false)
    expect(onPage.mock.calls).toEqual([['logs']])
  })

  test('while the modules\' pages are not known, what stands under them waits, then fades in at its place; known from the start, it is there at once', async () => {
    const rail = (pages: { segment: string; label: string }[] | null) => <AgentHistory projectId="p1" scope="p1" sessions={read('p1', agent({ status: 'done' }))} selectedAgentId={null} pages={pages} />
    const { rerender, unmount } = renderRail(rail(null))
    expect([screen.queryByTestId('sessions'), screen.queryByRole('link', { name: /Welcome/ })]).toEqual([null, null])
    rerender(inShell(rail([{ segment: 'logs', label: 'Logs' }])))
    expect((await screen.findByRole('link', { name: 'Logs' })).parentElement?.className).toContain('starting:opacity-0')
    expect(await screen.findByRole('link', { name: /Welcome/ })).toBeTruthy()
    unmount()
    renderRail(rail([{ segment: 'logs', label: 'Logs' }]))
    expect(screen.getByRole('link', { name: 'Logs' }).parentElement?.className).not.toContain('starting:opacity-0')
  })
})

describe('the row of a session just started, until its own lands', () => {
  test('a session selected before its row lands highlights the starting row (#784)', () => {
    // Start navigates to the run's id right away; its card, and so its row, arrives a beat
    // later. The highlight belongs on the optimistic row standing in for it, not on the home row.
    const { container, rerender } = renderRail(
      <AgentHistory projectId="p1" scope="p1" sessions={read('p1')} selectedAgentId={null} />,
    )
    rerender(inShell(<AgentHistory projectId="p1" scope="p1" sessions={read('p1')} selectedAgentId="run-2" started={{ tick: 1, intent: 'add dark mode', id: 'run-2', projectId: 'p1' }} />))
    const rows = [...container.querySelectorAll('a, button')]
    const home = rows.find(row => row.textContent?.trim() === 'New agent session')
    const starting = rows.find(row => row.hasAttribute('data-stand-in'))
    expect(starting?.getAttribute('aria-current')).toBe('page')
    expect(home?.getAttribute('aria-current')).toBe(null)
  })

  test('the starting row retires when the run it stands in for lands, even if it never ran', () => {
    // The agents list polls every 2s, so a session that starts and fails inside one interval is never
    // once observed `running`. The stand-in used to wait for a running row to hand over to, so it
    // sat beside the finished session's own row claiming a second session was starting, until a
    // 20s deadline swept it. Landing is the handover, whatever status the agent landed in.
    const { container, rerender } = renderRail(
      <AgentHistory projectId="p1" scope="p1" sessions={read('p1')} selectedAgentId={null} />,
    )
    rerender(inShell(<AgentHistory projectId="p1" scope="p1" sessions={read('p1')} selectedAgentId={null} started={{ tick: 1, intent: 'hi', id: 'run-9', projectId: 'p1' }} />))
    expect([...container.querySelectorAll('a, button')].some(row => row.hasAttribute('data-stand-in'))).toBe(true)

    // The poll catches up: the agent is already over, and was never seen running.
    rerender(inShell(<AgentHistory
          projectId="p1" scope="p1"
          sessions={read('p1', agent({ id: 'run-9', status: 'failed', intent: 'hi' }))}
          selectedAgentId={null} started={{ tick: 1, intent: 'hi', id: 'run-9', projectId: 'p1' }}
        />))
    const rows = [...container.querySelectorAll('a, button')]
    expect(rows.some(row => row.hasAttribute('data-stand-in'))).toBe(false)
    expect(rows.some(row => row.textContent === 'hi')).toBe(true)
  })

  test('the starting row survives a run that was already there when Start was clicked', () => {
    // The guard against retiring the stand-in on the wrong evidence: an older session in the list
    // is not the one being waited for, so its presence must not count as the handover.
    const older = agent({ id: 'run-old', status: 'done', intent: 'earlier work' })
    const { container, rerender } = renderRail(
      <AgentHistory projectId="p1" scope="p1" sessions={read('p1', older)} selectedAgentId={null} />,
    )
    rerender(inShell(<AgentHistory projectId="p1" scope="p1" sessions={read('p1', older)} selectedAgentId={null} started={{ tick: 1, intent: 'hi', id: 'run-new', projectId: 'p1' }} />))
    expect([...container.querySelectorAll('a, button')].some(row => row.hasAttribute('data-stand-in'))).toBe(true)
  })

  test('a start while another agent works has its starting row at once, marked as the page it opened, until its own row lands', () => {
    // Any run at work used to count as the one just started: with another agent working, the usual
    // day, the new run had no row until its own landed seconds later, and nothing in the list was marked.
    const atWork = agent({ id: 'run-old', status: 'running', intent: 'earlier work' })
    const { container, rerender } = renderRail(
      <AgentHistory projectId="p1" scope="p1" sessions={read('p1', atWork)} selectedAgentId={null} />,
    )
    const standIn = () => [...container.querySelectorAll('a, button')].find(row => row.hasAttribute('data-stand-in'))
    rerender(inShell(<AgentHistory projectId="p1" scope="p1" sessions={read('p1', atWork)} selectedAgentId="run-new" started={{ tick: 1, intent: 'hi', id: 'run-new', projectId: 'p1' }} />))
    expect(standIn()?.getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'earlier work' }).getAttribute('aria-current')).toBe(null)
    rerender(inShell(<AgentHistory projectId="p1" scope="p1" sessions={read('p1', agent({ id: 'run-new', intent: 'hi' }), atWork)} selectedAgentId="run-new" started={{ tick: 1, intent: 'hi', id: 'run-new', projectId: 'p1' }} />))
    expect(standIn()).toBeUndefined()
    expect(screen.getByRole('link', { name: 'hi' }).getAttribute('aria-current')).toBe('page')
  })

  test('the starting row of a start that brought no run goes after twenty seconds, while another agent works too', () => {
    vi.useFakeTimers()
    try {
      const atWork = agent({ id: 'run-old', status: 'running', intent: 'earlier work' })
      const { container, rerender } = renderRail(
        <AgentHistory projectId="p1" scope="p1" sessions={read('p1', atWork)} selectedAgentId={null} />,
      )
      const standIn = () => [...container.querySelectorAll('a, button')].some(row => row.hasAttribute('data-stand-in'))
      rerender(inShell(<AgentHistory projectId="p1" scope="p1" sessions={read('p1', atWork)} selectedAgentId={null} started={{ tick: 1, intent: 'hi', id: 'run-gone', projectId: 'p1' }} />))
      expect(standIn()).toBe(true)
      act(() => void vi.advanceTimersByTime(19_000))
      expect(standIn()).toBe(true)
      act(() => void vi.advanceTimersByTime(1_000))
      // Not kept for the moment the other agent ends, to come up then for a run that never was.
      expect(standIn()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  test('a run the list already holds when its start comes back gets no starting row, running or ended', () => {
    // A start takes seconds, and the list polls every 2s: the run's own row is often there
    // before the start reports its id. That row is the run; a stand-in beside it would be a second one.
    const running = agent({ id: 'run-7', status: 'running', intent: 'hi' })
    const { container, rerender } = renderRail(
      <AgentHistory projectId="p1" scope="p1" sessions={read('p1', running)} selectedAgentId={null} />,
    )
    const standIn = () => [...container.querySelectorAll('a, button')].some(row => row.hasAttribute('data-stand-in'))
    rerender(inShell(<AgentHistory projectId="p1" scope="p1" sessions={read('p1', running)} selectedAgentId="run-7" started={{ tick: 1, intent: 'hi', id: 'run-7', projectId: 'p1' }} />))
    expect(standIn()).toBe(false)
    rerender(inShell(<AgentHistory projectId="p1" scope="p1" sessions={read('p1', { ...running, status: 'done' })} selectedAgentId="run-7" started={{ tick: 1, intent: 'hi', id: 'run-7', projectId: 'p1' }} />))
    expect(standIn()).toBe(false)
  })
})

// The rail is the shadcn Sidebar now (shared shell), a fixed-width in-flow column rather than the
// bespoke collapsing <aside> of #862 — the shadcn Sidebar owns collapse, and the shell never drove
// the old prop, so those strip/float tests are retired with it.
describe("the project's menu, its name at the column's head", () => {
  test('its folder and its editor first, then what the modules offer: Open on GitHub, Remove project', async () => {
    const github: MountedAction<'project.menu'> = { place: 'project.menu', id: 'open-on-github', label: 'Open on GitHub', order: 10, offer: () => ({ href: 'https://github.com/o/r' }), package: '@openagt/github', module: 'github', projects: ['p1'] }
    const remove: MountedAction<'project.menu'> = { place: 'project.menu', id: 'remove', label: 'Remove project…', order: 1000, offer: () => ({ danger: true }), package: '@openagt/projects', module: 'projects', projects: ['p1'] }
    const actions = { 'project.menu': [github, remove] }
    renderRail(
      <ModulesContext.Provider value={mountedOf({ actions })}>
        <AgentHistory projectId="p1" scope="p1" sessions={read('p1')} selectedAgentId={null} />
      </ModulesContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: "p1: the project's menu" }))
    await waitFor(() => expect(screen.getByText('Remove project…')).toBeTruthy())
    expect(screen.getAllByRole('menuitem').map(item => item.textContent!.trim())).toEqual(['Open folder', 'Open in editor', 'Open on GitHub', 'Remove project…'])
    fireEvent.click(screen.getByText('Open folder'))
    await waitFor(() => expect(sendOpenInApp).toHaveBeenCalledWith('p1', 'files'))
  })
})

const proj = (id: string, name: string): ProjectSummary => ({ id, path: `/${id}`, addedAt: '2026-01-01T00:00:00.000Z', name })

describe('AgentHistory New button (#new-button)', () => {
  test('with no project, New starts a session with no project', () => {
    let started: string | null = null
    renderRail(
      <AgentHistory
        projectId={null}
        sessions={read(null)}
        projects={[]}
        onNewAgentInProject={id => (started = id)}
        selectedAgentId={null}
       
      />,
    )
    fireEvent.click(screen.getByText('New agent session'))
    expect(started).toBe('session')
  })

  test('with projects and none picked, New is one click to a session with no project: where it works is picked on its page', () => {
    let started: string | null = null
    renderRail(
      <AgentHistory
        projectId={null}
        sessions={read(null)}
        projects={[proj('p1', 'alpha'), proj('p2', 'beta')]}
        onNewAgentInProject={id => (started = id)}
        selectedAgentId={null}
       
      />,
    )
    const button = screen.getByRole('link', { name: 'New agent session' })
    expect(button.getAttribute('aria-haspopup')).toBeNull()
    fireEvent.click(button)
    expect(started).toBe('session')
  })

  test('inside a project, New starts another session in that project', () => {
    let started: string | null = null
    renderRail(
      <AgentHistory
        projectId="p9" scope="p9"
        sessions={read('SCOPE')}
        projects={[proj('p1', 'alpha'), proj('p9', 'nine')]}
        onNewAgentInProject={id => (started = id)}
        selectedAgentId={null}
       
      />,
    )
    fireEvent.click(screen.getByText('New agent session'))
    expect(started).toBe('p9')
  })

  test('with all projects showing, New opens a session with no project even on a project\'s own page', () => {
    let started: string | null = null
    renderRail(<AgentHistory projectId="p2" sessions={read(null)} selectedAgentId={null} projects={[proj('p1', 'alpha'), proj('p2', 'beta')]} onNewAgentInProject={id => (started = id)} />)
    fireEvent.click(screen.getByRole('link', { name: 'New agent session' }))
    expect(started).toBe('session')
  })
})

describe('the rail marks the page that is open', () => {
  const PAGES = [{ segment: 'logs', label: 'Logs' }]
  /** The Settings gear at the rail's foot, a link. */
  const gear = () => within(screen.getByRole('navigation', { name: 'Projects' })).getByRole('link', { name: 'Settings' })
  /** The Settings row of a picked project's column, not the rail's gear. */
  const columnSettings = () => screen.queryAllByRole('link', { name: 'Settings' }).filter(link => !link.closest('nav[aria-label="Projects"]'))
  /** Which of the rail's ways somewhere say they are the page open now: the rows at its top, and the gear at its foot. */
  const current = () => [['Overview', screen.getByRole('link', { name: 'Overview' })], ['Logs', screen.getByRole('link', { name: 'Logs' })], ['Settings', gear()]].filter(([, row]) => (row as HTMLElement).getAttribute('aria-current') === 'page').map(([name]) => name)

  test('with no project, no page and no Settings open, the Overview row is the one marked', () => {
    renderRail(<AgentHistory projectId={null} sessions={read(null)} selectedAgentId={null} pages={PAGES} />)
    expect(current()).toEqual(['Overview'])
    // Not marked is no attribute at all, on a row as on the gear.
    expect(screen.getByRole('link', { name: 'Logs' }).hasAttribute('aria-current')).toBe(false)
    expect(gear().hasAttribute('aria-current')).toBe(false)
  })

  test('on a module\'s page its row is the one marked, and inside a project none is', () => {
    const { unmount } = renderRail(<AgentHistory projectId={null} sessions={read(null)} selectedAgentId={null} pages={PAGES} activePage="logs" />)
    expect(current()).toEqual(['Logs'])
    unmount()
    renderRail(<AgentHistory projectId="p1" scope="p1" sessions={read('p1')} selectedAgentId={null} pages={PAGES} />)
    expect(current()).toEqual([])
  })

  test('the gear opens Settings', async () => {
    const onSettings = vi.fn()
    renderRail(<AgentHistory projectId={null} sessions={read(null)} selectedAgentId={null} pages={PAGES} onSettings={onSettings} />)
    fireEvent.click(gear())
    expect(onSettings).toHaveBeenCalledTimes(1)
  })

  test("a picked project's column links its own settings, last in the nav (#2640); with every project showing there is none", () => {
    const onSettings = vi.fn()
    const { unmount } = renderRail(<AgentHistory projectId={null} scope="p1" sessions={read('p1')} selectedAgentId={null} pages={PAGES} onSettings={onSettings} />)
    const [link] = columnSettings()
    expect(link!.getAttribute('href')).toBe('/settings/project/p1')
    expect(link!.hasAttribute('aria-current')).toBe(false)
    expect(link!.previousElementSibling).toBe(screen.getByRole('link', { name: 'Logs' }))
    fireEvent.click(link!)
    expect(onSettings).toHaveBeenCalledWith('project', 'p1')
    unmount()
    renderRail(<AgentHistory projectId={null} sessions={read(null)} selectedAgentId={null} pages={PAGES} />)
    expect(columnSettings()).toEqual([])
  })
})

// A phone has no width for the rail beside the page (#1824): it is a sheet over the page.
describe('AgentHistory on a phone', () => {
  test('the rail is closed until the menu\'s button is pressed, and going somewhere from it closes it', async () => {
    const wide = phoneScreen()
    try {
      const onPage = vi.fn()
      const onOpenSession = vi.fn()
      const ui = (
        <SidebarProvider>
          <PagesBar pages={[]} activePage={null} overviewActive={false} overviewHref="/" onOverview={() => {}} pageHref={segment => `/${segment}`} onPage={() => {}} newHref="/new" newActive={false} onNew={() => {}} waiting={0} />
          <AgentHistory projectId={null} scope="p1" sessions={read('p1', agent({ status: 'done' }))} selectedAgentId={null} onOpenSession={onOpenSession} pages={[{ segment: 'logs', label: 'Logs' }]} onPage={onPage} />
        </SidebarProvider>
      )
      render(<ModulesContext.Provider value={LISTS}>{ui}</ModulesContext.Provider>)
      expect(screen.queryByRole('link', { name: 'Logs' })).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'More' }))
      fireEvent.click(await screen.findByRole('link', { name: 'Logs' }))
      expect(onPage).toHaveBeenCalledWith('logs')
      await waitFor(() => expect(screen.queryByRole('link', { name: 'Logs' })).toBeNull())

      // An agent's row closes it too.
      fireEvent.click(screen.getByRole('button', { name: 'More' }))
      fireEvent.click(await screen.findByText("replace 'Hello, world!' with 'Welcome!'"))
      expect(onOpenSession).toHaveBeenCalledWith('p1', 'run-1')
      await waitFor(() => expect(screen.queryByText("replace 'Hello, world!' with 'Welcome!'")).toBeNull())
    } finally {
      wide()
    }
  })

  test('on a wide screen the rail is a column, always there', () => {
    renderRail(<AgentHistory projectId={null} scope="p1" sessions={read('p1')} selectedAgentId={null} pages={[{ segment: 'logs', label: 'Logs' }]} />)
    expect(screen.getByRole('link', { name: 'Logs' })).toBeTruthy()
  })
})
