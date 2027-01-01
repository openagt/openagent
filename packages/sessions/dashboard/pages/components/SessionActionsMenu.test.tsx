import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import { act, cleanup, fireEvent, render as renderAlone, screen, waitFor } from '@testing-library/react'
import { SESSIONS_ID } from '../../../../ui/src/project-address.js'

// The session's menu holds the folder / editor / Stop / Delete actions, so it pulls
// their RPC + editor reads; stub them.
const openSession = vi.fn(async () => ({ ok: true as const }))
const stopSession = vi.fn(async (): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }))
const removeSession = vi.fn(async () => ({ ok: true as const }))
const renameSession = vi.fn(async (_projectId: string, _input: { sessionId: string; name: string }): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true }))
const openSettings = vi.hoisted(() => vi.fn())
vi.mock('../../../../ui/dashboard/lib/host-services.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../ui/dashboard/lib/host-services.js')>()
  return { ...actual, INERT_HOST_SERVICES: { ...actual.INERT_HOST_SERVICES, openSettings } }
})
vi.mock('../../parts/server.js', () => ({ projectSessions: { open: openSession, stop: stopSession, remove: removeSession, rename: renameSession } }))
// The editor picker (#727) lives in the menu's editor submenu; stub the preference store and the
// detected-editors read so the tests drive a fixed set.
const updatePreferences = vi.hoisted(() => vi.fn())
const pinSession = vi.hoisted(() => vi.fn())
let prefs: { editor?: string; pinnedSessions?: string[] } = {}
let detectedEditors: { bin: string; label: string }[] = []
vi.mock('../../../../ui/dashboard/lib/preferences.js', () => ({ usePreferences: () => prefs, usePreferencesLoaded: () => true, updatePreferences, pinSession }))
vi.mock('../../../../ui/dashboard/lib/editors.js', () => ({ useDetectedEditors: () => detectedEditors }))

const { SessionActionsMenu } = await import('./SessionActionsMenu.js')
const { ModulesContext, mountedOf } = await import('@openagt/ui/module/testing')
type MountedAction<P extends import('@openagt/ui/module').ActionPlace> = import('@openagt/ui/module/testing').MountedAction<P>
const { useStop } = await import('@openagt/sessions/parts')

const { ModuleHostContext } = await import('@openagt/ui/module')
const { fakeHost } = await import('@openagt/ui/module/testing')

/** The menu as the dashboard draws it: inside its module. */
const host = fakeHost('@openagt/sessions')
const InModule = ({ children }: { children: ReactNode }) => <ModuleHostContext.Provider value={host}>{children}</ModuleHostContext.Provider>
const render = (ui: ReactElement) => renderAlone(ui, { wrapper: InModule })

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: /session actions/i }))

beforeEach(() => {
  openSession.mockClear()
  removeSession.mockClear()
  renameSession.mockClear()
  updatePreferences.mockClear()
  prefs = {}
  detectedEditors = []
})
afterEach(cleanup)

describe('SessionActionsMenu (#toolbar-menu)', () => {
  test("the session's menu holds what belongs to the session, and the modules' items after what opens the session's own", async () => {
    const home: MountedAction<'chat.menu'> = { place: 'chat.menu', id: 'open-on-github', label: 'Open on GitHub', offer: () => ({ href: 'https://github.com/o/r' }), package: '@openagt/github', module: 'github', projects: ['p1'] }
    render(
      <ModulesContext.Provider value={mountedOf({ actions: { 'chat.menu': [home] } })}>
        <SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="my session" onDeleted={vi.fn()} />
      </ModulesContext.Provider>,
    )
    openMenu()
    // No retained worktree here, so the folder item names the project root it will actually open.
    await waitFor(() => expect(screen.getByText('Open on GitHub')).toBeTruthy())
    expect(screen.getAllByRole('menuitem').map(item => item.textContent!.trim())).toEqual(['Pin', 'Rename…', 'Copy link', 'Open project folder', 'Open in editor', 'Open on GitHub', 'Delete session…'])
  })

  test('Pin pins the session, and Unpin takes its pin off', async () => {
    prefs = { pinnedSessions: ['session-0'] }
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} />)
    openMenu()
    fireEvent.click(await screen.findByText('Pin'))
    expect(pinSession).toHaveBeenLastCalledWith('session-1', true)
    cleanup()
    prefs = { pinnedSessions: ['session-0', 'session-1'] }
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} />)
    openMenu()
    fireEvent.click(await screen.findByText('Unpin'))
    expect(pinSession).toHaveBeenLastCalledWith('session-1', false)
  })

  test('Rename… opens on the name the session has, and saves the one typed; a refusal is said there (#3444)', async () => {
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="Turning off a setting" />)
    openMenu()
    fireEvent.click(await screen.findByText('Rename…'))
    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Name' })
    const press = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Rename' })
    expect([field.value, press().disabled]).toEqual(['Turning off a setting', true])
    fireEvent.change(field, { target: { value: '  ' } })
    expect(press().disabled).toBe(true)
    fireEvent.change(field, { target: { value: ' Dark mode ' } })
    renameSession.mockResolvedValueOnce({ ok: false, error: 'Could not save the name.' })
    fireEvent.click(press())
    expect((await screen.findByRole('alert')).textContent).toBe('Could not save the name.')
    fireEvent.click(press())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(renameSession.mock.calls).toEqual([['p1', { sessionId: 'session-1', name: 'Dark mode' }], ['p1', { sessionId: 'session-1', name: 'Dark mode' }]])
  })

  test("Copy link copies the whole address of the session's page, and says so", async () => {
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} />)
    openMenu()
    fireEvent.click(await screen.findByText('Copy link'))
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/p1/session-1`)
    expect(await screen.findByText('Copied')).toBeTruthy()
  })

  test('opening the folder addresses this session, whichever checkout it resolves to', async () => {
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} onDeleted={vi.fn()} />)
    openMenu()
    fireEvent.click(await screen.findByText('Open project folder'))
    await waitFor(() => expect(openSession).toHaveBeenCalledWith('p1', { sessionId: 'session-1', target: 'files' }))
  })

  test("names the folder item for what it opens once the session's worktree is gone (#1195)", async () => {
    // A finished, non-retained session has no checkout of its own, so the item resolves to the project
    // root. Promising "the session's folder" there was a lie the user could not see.
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} onDeleted={vi.fn()} />)
    openMenu()
    expect(await screen.findByText('Open project folder')).toBeTruthy()
    expect(screen.queryByText("Open session's folder")).toBeNull()
    // The editor opens the same project root, and says so.
    fireEvent.click(screen.getByText('Open in editor'))
    expect((await screen.findByRole('menuitem', { name: 'Open the project' })).title).toBe('This session has no folder of its own')
    cleanup()

    // A retained worktree still exists, so the session wording is honest again.
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} retainedWorktree onDeleted={vi.fn()} />)
    openMenu()
    expect(await screen.findByText("Open session's folder")).toBeTruthy()
    fireEvent.click(screen.getByText('Open in editor'))
    expect(await screen.findByRole('menuitem', { name: "Open this session's folder" })).toBeTruthy()
  })

  test('copies the command that reopens the session in a terminal (#1195)', async () => {
    const writeText = vi.fn(async () => {})
    Object.assign(navigator, { clipboard: { writeText } })
    const events = [
      { kind: 'session', driver: 'claude', workspace: '/repo/.openagent/worktrees/session-1', fake: false },
      { kind: 'coding-agent-session', codingAgentSessionId: '45015d11-755b-423c-ae71-8dbfd54f7cce' },
    ] as never
    // The command is the session's coding agent's to say, and comes with the session's read.
    const resume = "mkdir -p '/repo/.openagent/worktrees/session-1' && cd '/repo/.openagent/worktrees/session-1' && claude --resume 45015d11-755b-423c-ae71-8dbfd54f7cce"
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={events} onDeleted={vi.fn()} resumeCommand={resume} />)
    openMenu()
    // The id is visible in its own right: it is the only handle on the conversation off-dashboard.
    expect(await screen.findByText('45015d11')).toBeTruthy()
    fireEvent.click(screen.getByText('Copy resume command'))
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(resume),
    )
    // And it says so, since a click that only fills the clipboard shows nothing otherwise.
    await waitFor(() => expect(screen.getByText('Copied')).toBeTruthy())
  })

  test('offers nothing to copy for a session that never reported its coding agent session', async () => {
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} onDeleted={vi.fn()} />)
    openMenu()
    await waitFor(() => expect(screen.getByText('Open in editor')).toBeTruthy())
    expect(screen.queryByText('Copy resume command')).toBeNull()
    expect(screen.queryByText('Copy session id')).toBeNull()
  })

  test('Delete asks to confirm before deleting', async () => {
    const onDeleted = vi.fn()
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="my session" onDeleted={onDeleted} />)
    openMenu()
    fireEvent.click(await screen.findByText('Delete session…'))
    // The confirm dialog, not a bare delete: the session and its history go for good.
    await waitFor(() => expect(screen.getByText('Delete this session?')).toBeTruthy())
    expect(removeSession).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(removeSession).toHaveBeenCalledWith('p1', { sessionId: 'session-1' }))
  })

  test("the question is the session's it was asked for: with another one shown, it is gone, and nothing is deleted", async () => {
    const page = (sessionId: string) => <SessionActionsMenu projectId="p1" sessionId={sessionId} events={[]} label={sessionId} onDeleted={vi.fn()} />
    const { rerender } = render(page('session-1'))
    openMenu()
    fireEvent.click(await screen.findByText('Delete session…'))
    await screen.findByText('Delete this session?')
    // The browser's Back, pressed over the question.
    rerender(page('session-2'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull())
    expect(removeSession).not.toHaveBeenCalled()
  })

  test("Delete names what stays and what is lost: a session on a branch keeps its commits; one in the project's folder leaves its changes there; one with no project loses what it did not push", async () => {
    const { unmount } = render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} onDeleted={vi.fn()} />)
    openMenu()
    fireEvent.click(await screen.findByText('Delete session…'))
    expect((await screen.findByText(/and its uncommitted changes forever\. Its commits and pull requests stay\./)).textContent).not.toMatch(/project’s folder/)
    unmount()

    const inFolder = render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} inFolder onDeleted={vi.fn()} />)
    openMenu()
    fireEvent.click(await screen.findByText('Delete session…'))
    await screen.findByText(/Its changes in the project’s folder stay\./)
    expect(screen.queryByText(/commits/)).toBeNull()
    inFolder.unmount()

    // With no project, its repos are copies in its own folder: what was not pushed goes with it.
    render(<SessionActionsMenu projectId={SESSIONS_ID} sessionId="session-1" events={[]} onDeleted={vi.fn()} />)
    openMenu()
    fireEvent.click(await screen.findByText('Delete session…'))
    await screen.findByText(/and its folder forever: work that was not pushed is lost\./)
    expect(screen.queryByText(/commits/)).toBeNull()
  })

  test('while the delete is on its way, the focus stays on its button in the dialog', async () => {
    let done = (_: { ok: true }) => {}
    removeSession.mockImplementationOnce(() => new Promise(resolve => (done = resolve)))
    const onDeleted = vi.fn()
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="my session" onDeleted={onDeleted} />)
    openMenu()
    fireEvent.click(await screen.findByText('Delete session…'))
    const confirm = await screen.findByRole('button', { name: 'Delete' })
    confirm.focus()
    fireEvent.click(confirm)
    const busy = await screen.findByRole('button', { name: 'Deleting…' })
    expect(document.activeElement).toBe(busy)
    expect(busy.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(busy)
    expect(removeSession).toHaveBeenCalledTimes(1)
    done({ ok: true })
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1))
  })
})

describe('the live-session action: Stop', () => {
  test('a live session offers Stop, and no Merge while it works', async () => {
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} live onDeleted={vi.fn()} />)
    openMenu()
    await waitFor(() => expect(screen.getByText('Stop agent')).toBeTruthy())
    expect(screen.queryByText(/Merge/)).toBeNull()
  })

  test('an ended session offers no Stop', async () => {
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} live={false} onDeleted={vi.fn()} />)
    openMenu()
    await waitFor(() => expect(screen.getByText('Open in editor')).toBeTruthy())
    expect(screen.queryByText('Stop agent')).toBeNull()
  })

  test('a landed Stop reads "Stopping…" until the session is no longer live, and a continued session is stoppable again', async () => {
    const ui = (live: boolean) => <SessionActionsMenu projectId="p1" sessionId="session-menu-stop" events={[]} live={live} onDeleted={vi.fn()} />
    const { rerender } = render(ui(true))
    openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop agent' }))
    await waitFor(() => expect(stopSession).toHaveBeenCalledWith('p1', { sessionId: 'session-menu-stop' }))
    openMenu()
    expect((await screen.findByRole('menuitem', { name: 'Stopping…' })).getAttribute('aria-disabled')).toBe('true')
    rerender(ui(false))
    rerender(ui(true))
    expect(await screen.findByRole('menuitem', { name: 'Stop agent' })).toBeTruthy()
  })

  test('another press of the menu is not a Stop: Stop still reads as Stop while a folder opens', async () => {
    let opened!: (value: { ok: true }) => void
    openSession.mockReturnValueOnce(new Promise(resolve => (opened = resolve)))
    render(<SessionActionsMenu projectId="p1" sessionId="session-menu-open" events={[]} live onDeleted={vi.fn()} />)
    openMenu()
    fireEvent.click(await screen.findByText("Open session's folder"))
    openMenu()
    expect(await screen.findByRole('menuitem', { name: 'Stop agent' })).toBeTruthy()
    await act(async () => opened({ ok: true }))
  })

  test('a Stop that reached nothing says why, and holds nothing', async () => {
    stopSession.mockResolvedValueOnce({ ok: false, error: 'This session is on another-box.' })
    render(<SessionActionsMenu projectId="p1" sessionId="session-menu-refused" events={[]} live onDeleted={vi.fn()} />)
    openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop agent' }))
    openMenu()
    expect(await screen.findByText('This session is on another-box.')).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Stop agent' }).getAttribute('aria-disabled')).toBeNull()
  })

  test("the menu's Stop and the message box's are one press: pressed in the menu, the box's reads Stopping too", async () => {
    function BoxStop() {
      const { stopping } = useStop('p1', 'session-menu-one', true)
      return <span>{stopping ? 'box: stopping' : 'box: stop'}</span>
    }
    render(
      <>
        <SessionActionsMenu projectId="p1" sessionId="session-menu-one" events={[]} live onDeleted={vi.fn()} />
        <BoxStop />
      </>,
    )
    expect(screen.getByText('box: stop')).toBeTruthy()
    openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop agent' }))
    expect(await screen.findByText('box: stopping')).toBeTruthy()
  })

  test('a session stopped from the menu and continued later can be stopped again', async () => {
    stopSession.mockClear()
    const { rerender } = render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} live onDeleted={vi.fn()} />)
    openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop agent' }))
    await waitFor(() => expect(stopSession).toHaveBeenCalledTimes(1))
    openMenu()
    expect(await screen.findByRole('menuitem', { name: 'Stopping…' })).toBeTruthy()
    rerender(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} live={false} onDeleted={vi.fn()} />)
    rerender(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} live onDeleted={vi.fn()} />)
    const stop = await screen.findByRole('menuitem', { name: 'Stop agent' })
    expect(stop.getAttribute('aria-disabled')).toBeNull()
  })

  test('a Stop for A, still out or landed once B is shown, leaves B stoppable', async () => {
    let finish!: () => void
    stopSession.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ ok: true }) }))
    const ui = (sessionId: string) => <SessionActionsMenu projectId="p1" sessionId={sessionId} events={[]} live onDeleted={vi.fn()} />
    const { rerender } = render(ui('A'))
    openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop agent' }))
    await waitFor(() => expect(stopSession).toHaveBeenCalledWith('p1', { sessionId: 'A' }))
    rerender(ui('B'))
    openMenu()
    expect((await screen.findByRole('menuitem', { name: 'Stop agent' })).getAttribute('aria-disabled')).toBeNull()
    await act(async () => finish())
    expect((await screen.findByRole('menuitem', { name: 'Stop agent' })).getAttribute('aria-disabled')).toBeNull()
  })

  test('while OpenAgent is not answering, Stop is off and sends nothing', async () => {
    const { OpenAgentDownContext } = await import('../../../../ui/dashboard/lib/use-openagent-health.js')
    stopSession.mockClear()
    render(
      <OpenAgentDownContext.Provider value>
        <SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} live onDeleted={vi.fn()} />
      </OpenAgentDownContext.Provider>,
    )
    openMenu()
    const stop = await screen.findByRole('menuitem', { name: 'Stop agent' })
    expect(stop.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(stop)
    expect(stopSession).not.toHaveBeenCalled()
  })
})

describe('the rule above Stop and Delete', () => {
  test('a finished session with something to delete has one rule above it', async () => {
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} onDeleted={vi.fn()} />)
    openMenu()
    const menu = await screen.findByRole('menu')
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1)
  })
})

describe('the editor picker in the menu (#727)', () => {
  const openEditorMenu = async () => {
    openMenu()
    fireEvent.click(await screen.findByText('Open in editor'))
  }

  test('picking a detected editor stores its CLI bin', async () => {
    detectedEditors = [
      { bin: 'code', label: 'VS Code' },
      { bin: 'cursor', label: 'Cursor' },
    ]
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} />)
    await openEditorMenu()
    fireEvent.click(await screen.findByText('Cursor'))
    expect(updatePreferences).toHaveBeenCalledWith({ editor: 'cursor' })
  })

  test('picking Default clears the editor', async () => {
    prefs = { editor: 'cursor' }
    detectedEditors = [{ bin: 'cursor', label: 'Cursor' }]
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} />)
    await openEditorMenu()
    // "Default" names the setting a person sets to choose it.
    expect(await screen.findByText('$OPENAGENT_EDITOR, or code')).toBeTruthy()
    // The pick is said as a radio's, checked or not, not only drawn.
    expect(screen.getAllByRole('menuitemradio').map(item => [item.textContent, item.getAttribute('aria-checked')])).toEqual([
      ['Default$OPENAGENT_EDITOR, or code', 'false'],
      ['Cursorcursor', 'true'],
    ])
    fireEvent.click(await screen.findByText('Default'))
    expect(updatePreferences).toHaveBeenCalledWith({ editor: '' })
  })

  test('shows a stored editor that was not auto-detected as a custom row', async () => {
    prefs = { editor: 'mate' }
    detectedEditors = [{ bin: 'code', label: 'VS Code' }]
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} />)
    await openEditorMenu()
    await waitFor(() => expect(screen.getAllByText('mate').length).toBeGreaterThan(0))
  })
})

// An agent's page has one menu, whose button is the session's name.
describe('the menu of an agent\'s page', () => {
  test('the session\'s menu button is the session\'s name with a small arrow; the whole name on hover', () => {
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="Fix the login page" />)
    // Named by the name it shows, so a person who says or reads the name finds it.
    const button = screen.getByRole('button', { name: 'Fix the login page, session actions' })
    expect(button.textContent).toBe('Fix the login page')
    expect(button.getAttribute('title')).toBe('Fix the login page')
    expect(button.querySelector('svg')).toBeTruthy()
    expect(screen.queryByTestId('title-placeholder')).toBeNull()
  })

  test('a name not known yet is a grey bar in its place, and the menu opens all the same', async () => {
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} />)
    expect(screen.getByTestId('title-placeholder').className).toContain('bg-muted')
    openMenu()
    await waitFor(() => expect(screen.getByText('Open project folder')).toBeTruthy())
  })

  test('a name the session was being given comes in letter by letter, as the session\'s row in the list does; one that was only slow to load, or was there from the start, is plain', () => {
    const { rerender } = render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} naming />)
    rerender(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="Header comes in" />)
    const button = screen.getByRole('button', { name: /session actions/i })
    expect(button.textContent).toBe('Header comes in')
    expect(button.querySelectorAll('.letter-in').length).toBe('Header comes in'.length)
    cleanup()
    render(<SessionActionsMenu projectId="p1" sessionId="session-2" events={[]} label="Plain from the start" />)
    expect(screen.getByRole('button', { name: /session actions/i }).querySelectorAll('.letter-in').length).toBe(0)
    cleanup()
    // The bar stays up when the next session is opened: its name was not waited for.
    const next = render(<SessionActionsMenu projectId="p1" sessionId="session-4" events={[]} naming />)
    next.rerender(<SessionActionsMenu projectId="p1" sessionId="session-4" events={[]} label="First name" />)
    next.rerender(<SessionActionsMenu projectId="p1" sessionId="session-5" events={[]} label="Another session" />)
    expect(screen.getByRole('button', { name: /session actions/i }).querySelectorAll('.letter-in').length).toBe(0)
    cleanup()
    // An old session opened: the bar waits for the page's reads, with no name coming.
    const slow = render(<SessionActionsMenu projectId="p1" sessionId="session-3" events={[]} />)
    slow.rerender(<SessionActionsMenu projectId="p1" sessionId="session-3" events={[]} label="Opened later" />)
    expect(screen.getByRole('button', { name: /session actions/i }).querySelectorAll('.letter-in').length).toBe(0)
  })

  test('the session\'s menu shows and hides the details strip, when the page has one', async () => {
    const onToggle = vi.fn()
    const { rerender } = render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="x" details={{ open: false, onToggle }} />)
    openMenu()
    fireEvent.click(await screen.findByText('Show details'))
    expect(onToggle).toHaveBeenCalledTimes(1)
    rerender(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="x" details={{ open: true, onToggle }} />)
    openMenu()
    expect(await screen.findByText('Hide details')).toBeTruthy()
    cleanup()
    render(<SessionActionsMenu projectId="p1" sessionId="session-1" events={[]} label="x" />)
    openMenu()
    await waitFor(() => expect(screen.getByText('Open project folder')).toBeTruthy())
    expect(screen.queryByText(/details/)).toBeNull()
  })
})
