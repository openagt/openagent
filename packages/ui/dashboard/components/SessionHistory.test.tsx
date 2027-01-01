import type { ReactElement } from 'react'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import { inPlace } from '../lib/in-place.js'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SidebarProvider } from './ui/sidebar.js'
import { phoneScreen } from '../test-utils.js'
import { PagesBar } from './PhoneBar.js'

// SessionHistory pulls in AddProjectPanel, which imports the projects RPC stubs; stub them so
// nothing fetches an OpenAgent that is not there. Import SessionHistory after the mock is in place.
// Resolves to an empty list: AddProjectPanel (reachable from the rail) reads projects on demand.
const onProjects = vi.hoisted(() => vi.fn(() => Promise.resolve([])))
const sendAddProject = vi.hoisted(() => vi.fn())
const sendPickProjectDirectory = vi.hoisted(() => vi.fn())
// The project picker at the top reads the repos on this computer: none here.
const onRepos = vi.hoisted(() => vi.fn(() => Promise.resolve({ repos: [] })))
vi.mock('../rpc/projects.js', () => ({ sendOpenInApp, onProjects, sendAddProject, sendPickProjectDirectory, onRepos, sendAddRepoFolder: vi.fn(), onCloneTarget: vi.fn(), sendAddProjectFromAddress: vi.fn() }))
// The rail also carries the person's menu at its foot (#772 follow-up). Its theme row pulls the
// preferences into jsdom, which this suite deliberately avoids. It is about the list of sessions, not
// the menu (each has its own suite), so stub it out, and the person is a name.
vi.mock('./ThemeSubmenu.js', () => ({ ThemeSubmenu: () => null }))
vi.mock('../rpc/person.js', () => ({ onPerson: async () => ({ name: 'Ada Lovelace' }) }))

// The project's menu opens its folder and its editor.
const sendOpenInApp = vi.hoisted(() => vi.fn(async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true })))

const { SessionHistory } = await import('./SessionHistory.js')
const { useSessionsAt } = await import('../lib/sessions.js')
const { useModuleHost } = await import('../module/index.js')
const { ModulesContext, mountedOf } = await import('../lib/use-modules.js')
type MountedAction<P extends import('../module/places.js').ActionPlace> = import('../lib/use-modules.js').MountedAction<P>
const { forgetRemembered } = await import('../lib/use-async.js')

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

/** The module's list of sessions, stood in for (the logs module's, tested there): two sessions of p1, and the row of the session just started. */
function SessionList() {
  const { projectId, open, starting, gone, deleted } = useSessionsAt()
  const { sessionHref, openSession } = useModuleHost()
  return (
    <div data-testid="sessions" data-project={projectId ?? 'every'}>
      {starting && (
        <button type="button" data-stand-in aria-current={starting.open ? 'page' : undefined}>
          {starting.intent}
        </button>
      )}
      {['session-1', 'session-2'].filter(id => !gone.has(id)).map(id => (
        <a key={id} href={sessionHref('p1', id)} aria-current={open?.sessionId === id ? 'page' : undefined} onClick={inPlace(() => openSession('p1', id))}>
          {id}
        </a>
      ))}
      <button type="button" onClick={() => deleted('p1', 'session-1')}>
        delete session-1
      </button>
    </div>
  )
}
/** That module, on in p1 and in no project of p2's. */
const LISTS = mountedOf({ views: { 'app.sidebar': [{ place: 'app.sidebar', id: 'sessions', View: SessionList, package: '@openagt/logs', projects: ['p1'], sessions: true }] } })

// SessionHistory renders the shadcn <Sidebar>, which reads SidebarProvider context; wrap every render.
const inShell = (ui: ReactElement, modules = LISTS) => (
  <ModulesContext.Provider value={modules}>
    <SidebarProvider>{ui}</SidebarProvider>
  </ModulesContext.Provider>
)
const renderRail = (ui: ReactElement, modules = LISTS) => render(inShell(ui, modules))

describe('the list of sessions, a module\'s (`app.sidebar`)', () => {
  test('is drawn under the pages where the module is on, told where the person is and which sessions were deleted here; a press on a row goes there, a delete is told', () => {
    const onOpenSession = vi.fn()
    const onDeleted = vi.fn()
    renderRail(<SessionHistory projectId="p1" scope="p1" selectedSessionId="session-2" onOpenSession={onOpenSession} onDeleted={onDeleted} hrefOf={route => `/${route.projectId}/${route.sessionId}`} />)
    expect(screen.getByTestId('sessions').dataset['project']).toBe('p1')
    const row = screen.getByRole('link', { name: 'session-2' })
    expect([row.getAttribute('href'), row.getAttribute('aria-current')]).toEqual(['/p1/session-2', 'page'])
    fireEvent.click(row)
    expect(onOpenSession).toHaveBeenCalledWith('p1', 'session-2')
    fireEvent.click(screen.getByRole('button', { name: 'delete session-1' }))
    expect(onDeleted).toHaveBeenCalledWith('p1', 'session-1')
    cleanup()
    renderRail(<SessionHistory projectId="p1" scope="p1" gone={new Set(['session-1'])} selectedSessionId={null} />)
    expect(screen.queryByRole('link', { name: 'session-1' })).toBeNull()
  })

  test('in a project where the module is off the sidebar lists no session; with every project shown it lists them, whichever have it', () => {
    renderRail(<SessionHistory projectId={null} scope="p2" selectedSessionId={null} />)
    expect(screen.getByRole('link', { name: 'Overview' })).toBeTruthy()
    expect(screen.queryByTestId('sessions')).toBeNull()
    cleanup()
    renderRail(<SessionHistory projectId={null} selectedSessionId={null} />)
    expect(screen.getByTestId('sessions').dataset['project']).toBe('every')
  })

  test("while the modules are on their way its room is held, and none of it is left once no module has one", () => {
    const rail = <SessionHistory projectId={null} selectedSessionId={null} />
    const { rerender } = renderRail(rail, mountedOf({ loaded: false }))
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    rerender(inShell(rail, mountedOf()))
    expect(screen.queryByTestId('sessions')).toBeNull()
  })

  test('what waits on the person is no part of the sidebar: the Overview row carries its count', () => {
    const asks = (n: number): Waiting => ({ projectId: 'p1', projectName: 'p1', kind: 'waiting', module: 'ask', scope: 'session', session: `r${n}`, id: `r${n}:q`, words: 'Needs answer', title: `Session ${n}`, mark: 'question' })
    renderRail(<SessionHistory projectId={null} selectedSessionId={null} waiting={[1, 2, 3].map(asks)} />)
    expect(screen.getByRole('link', { name: /^Overview/ }).textContent).toBe('Overview3')
    expect([screen.queryByText('Waiting on human'), screen.queryByText('Session 1')]).toEqual([null, null])
  })

  test("everything under the column's head is one scroll: the pages and the list", () => {
    renderRail(<SessionHistory projectId="p1" scope="p1" selectedSessionId={null} />)
    const viewport = document.querySelector<HTMLElement>('[data-slot="sidebar-content"] [data-slot="scroll-area-viewport"]')!
    for (const name of [/^New agent session/, /^Overview/, 'session-1']) expect(viewport.contains(screen.getByRole('link', { name }))).toBe(true)
    // The column's head, with the project's name, and the projects' rail stay out of it.
    for (const outside of ['[data-slot="sidebar-header"]', 'nav[aria-label="Projects"]']) expect(viewport.contains(document.querySelector(outside)!)).toBe(false)
  })

  test('a nav item is a link to its page: a plain click goes there in place, a click of the middle button is the browser\'s, for a new tab', () => {
    const onPage = vi.fn()
    renderRail(<SessionHistory projectId="p1" scope="p1" selectedSessionId={null} pages={[{ segment: 'logs', label: 'Logs' }]} onPage={onPage} hrefOf={route => `/${route.scope}/${route.page}`} />)
    const logs = screen.getByRole('link', { name: 'Logs' })
    expect(logs.getAttribute('href')).toBe('/p1/logs')
    expect(fireEvent.click(logs, { button: 1 })).toBe(true)
    expect(onPage).not.toHaveBeenCalled()
    expect(fireEvent.click(logs)).toBe(false)
    expect(onPage.mock.calls).toEqual([['logs']])
  })

  test('while the modules\' pages are not known, what stands under them waits, then fades in at its place; known from the start, it is there at once', async () => {
    const rail = (pages: { segment: string; label: string }[] | null) => <SessionHistory projectId="p1" scope="p1" selectedSessionId={null} pages={pages} />
    const { rerender, unmount } = renderRail(rail(null))
    expect([screen.queryByTestId('sessions'), screen.queryByRole('link', { name: 'session-1' })]).toEqual([null, null])
    rerender(inShell(rail([{ segment: 'logs', label: 'Logs' }])))
    expect((await screen.findByRole('link', { name: 'Logs' })).parentElement?.className).toContain('starting:opacity-0')
    expect(await screen.findByRole('link', { name: 'session-1' })).toBeTruthy()
    unmount()
    renderRail(rail([{ segment: 'logs', label: 'Logs' }]))
    expect(screen.getByRole('link', { name: 'Logs' }).parentElement?.className).not.toContain('starting:opacity-0')
  })
})

describe('the row of a session just started, which its list draws until it has its own', () => {
  const rail = (over: Partial<Parameters<typeof SessionHistory>[0]> = {}) => inShell(<SessionHistory projectId="p1" scope="p1" selectedSessionId={null} {...over} />)
  const started = { tick: 1, intent: 'add dark mode', id: 'session-9', projectId: 'p1' }
  const standIn = () => document.querySelector('[data-stand-in]')

  test('a start has its row at once, marked as the page it opened; "New agent session" is not marked (#784)', () => {
    const { rerender } = render(rail())
    expect(standIn()).toBeNull()
    rerender(rail({ selectedSessionId: 'session-9', started }))
    expect([standIn()?.textContent, standIn()?.getAttribute('aria-current')]).toEqual(['add dark mode', 'page'])
    expect(screen.getByRole('link', { name: /^New agent session/ }).getAttribute('aria-current')).toBeNull()
  })

  test('one deleted before its list had it leaves no row', () => {
    const { rerender } = render(rail())
    rerender(rail({ started }))
    expect(standIn()).toBeTruthy()
    rerender(rail({ started, gone: new Set(['session-9']) }))
    expect(standIn()).toBeNull()
  })

  test('a start that brought no session has no row after twenty seconds', () => {
    vi.useFakeTimers()
    try {
      const { rerender } = render(rail())
      rerender(rail({ started }))
      act(() => void vi.advanceTimersByTime(19_000))
      expect(standIn()).toBeTruthy()
      act(() => void vi.advanceTimersByTime(1_000))
      expect(standIn()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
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
        <SessionHistory projectId="p1" scope="p1" selectedSessionId={null} />
      </ModulesContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: "p1: the project's menu" }))
    await waitFor(() => expect(screen.getByText('Remove project…')).toBeTruthy())
    expect(screen.getAllByRole('menuitem').map(item => item.textContent!.trim())).toEqual(['Open folder', 'Open in editor', 'Open on GitHub', 'Remove project…'])
    // Why the folder could not be opened is said in the menu, still open; once it opened, the menu closes.
    sendOpenInApp.mockResolvedValueOnce({ ok: false, error: 'No file manager on this computer' })
    fireEvent.click(screen.getByText('Open folder'))
    expect((await screen.findByRole('alert')).textContent).toBe('No file manager on this computer')
    expect(sendOpenInApp).toHaveBeenCalledWith('p1', 'files')
    fireEvent.click(screen.getByText('Open folder'))
    await waitFor(() => expect(screen.queryByText('Open folder')).toBeNull())
    expect(sendOpenInApp).toHaveBeenCalledTimes(2)
  })
})

const proj = (id: string, name: string): ProjectSummary => ({ id, path: `/${id}`, addedAt: '2026-01-01T00:00:00.000Z', name })

describe('SessionHistory New button (#new-button)', () => {
  test('with no project, New starts a session with no project', () => {
    let started: string | null = null
    renderRail(
      <SessionHistory
        projectId={null}
       
        projects={[]}
        onNewSessionInProject={id => (started = id)}
        selectedSessionId={null}
       
      />,
    )
    fireEvent.click(screen.getByText('New agent session'))
    expect(started).toBe('session')
  })

  test('with projects and none picked, New is one click to a session with no project: where it works is picked on its page', () => {
    let started: string | null = null
    renderRail(
      <SessionHistory
        projectId={null}
       
        projects={[proj('p1', 'alpha'), proj('p2', 'beta')]}
        onNewSessionInProject={id => (started = id)}
        selectedSessionId={null}
       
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
      <SessionHistory
        projectId="p9" scope="p9"
       
        projects={[proj('p1', 'alpha'), proj('p9', 'nine')]}
        onNewSessionInProject={id => (started = id)}
        selectedSessionId={null}
       
      />,
    )
    fireEvent.click(screen.getByText('New agent session'))
    expect(started).toBe('p9')
  })

  test('with all projects showing, New opens a session with no project even on a project\'s own page', () => {
    let started: string | null = null
    renderRail(<SessionHistory projectId="p2" selectedSessionId={null} projects={[proj('p1', 'alpha'), proj('p2', 'beta')]} onNewSessionInProject={id => (started = id)} />)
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
    renderRail(<SessionHistory projectId={null} selectedSessionId={null} pages={PAGES} />)
    expect(current()).toEqual(['Overview'])
    // Not marked is no attribute at all, on a row as on the gear.
    expect(screen.getByRole('link', { name: 'Logs' }).hasAttribute('aria-current')).toBe(false)
    expect(gear().hasAttribute('aria-current')).toBe(false)
  })

  test('on a module\'s page its row is the one marked, and inside a project none is', () => {
    const { unmount } = renderRail(<SessionHistory projectId={null} selectedSessionId={null} pages={PAGES} activePage="logs" />)
    expect(current()).toEqual(['Logs'])
    unmount()
    renderRail(<SessionHistory projectId="p1" scope="p1" selectedSessionId={null} pages={PAGES} />)
    expect(current()).toEqual([])
  })

  test('the gear opens Settings', async () => {
    const onSettings = vi.fn()
    renderRail(<SessionHistory projectId={null} selectedSessionId={null} pages={PAGES} onSettings={onSettings} />)
    fireEvent.click(gear())
    expect(onSettings).toHaveBeenCalledTimes(1)
  })

  test("a picked project's column links its own settings, last in the nav (#2640); with every project showing there is none", () => {
    const onSettings = vi.fn()
    const { unmount } = renderRail(<SessionHistory projectId={null} scope="p1" selectedSessionId={null} pages={PAGES} onSettings={onSettings} />)
    const [link] = columnSettings()
    expect(link!.getAttribute('href')).toBe('/settings/project/p1')
    expect(link!.hasAttribute('aria-current')).toBe(false)
    expect(link!.previousElementSibling).toBe(screen.getByRole('link', { name: 'Logs' }))
    fireEvent.click(link!)
    expect(onSettings).toHaveBeenCalledWith('project', 'p1')
    unmount()
    renderRail(<SessionHistory projectId={null} selectedSessionId={null} pages={PAGES} />)
    expect(columnSettings()).toEqual([])
  })
})

// A phone has no width for the rail beside the page (#1824): it is a sheet over the page.
describe('SessionHistory on a phone', () => {
  test('the rail is closed until the menu\'s button is pressed, and going somewhere from it closes it', async () => {
    const wide = phoneScreen()
    try {
      const onPage = vi.fn()
      const onOpenSession = vi.fn()
      const ui = (
        <SidebarProvider>
          <PagesBar pages={[]} activePage={null} overviewActive={false} overviewHref="/" onOverview={() => {}} pageHref={segment => `/${segment}`} onPage={() => {}} newHref="/new" newActive={false} onNew={() => {}} waiting={0} />
          <SessionHistory projectId={null} scope="p1" selectedSessionId={null} onOpenSession={onOpenSession} pages={[{ segment: 'logs', label: 'Logs' }]} onPage={onPage} />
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
      fireEvent.click(await screen.findByText('session-1'))
      expect(onOpenSession).toHaveBeenCalledWith('p1', 'session-1')
      await waitFor(() => expect(screen.queryByText('session-1')).toBeNull())
    } finally {
      wide()
    }
  })

  test('on a wide screen the rail is a column, always there', () => {
    renderRail(<SessionHistory projectId={null} scope="p1" selectedSessionId={null} pages={[{ segment: 'logs', label: 'Logs' }]} />)
    expect(screen.getByRole('link', { name: 'Logs' })).toBeTruthy()
  })
})
