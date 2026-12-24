import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Bot, UserRound } from 'lucide-react'
import type { ProjectSummary } from '../../src/index.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { DropdownMenuItem } from '@openagt/util-ui-elements'
import { hoverTooltip, openMenu } from '@openagt/util-ui-elements/testing'
import { linePress, loadingLines, setupLine } from '../test-utils.js'
import { ModulesContext, mountedOf, type MountedView } from '../lib/use-modules.js'
import { ShellProjectsContext } from '../lib/shell-projects.js'
import type { UiComposerControlProps } from '../module/index.js'
import { BoxMenu, useBoxMenu } from './BoxMenu.js'
import type { ControlBox } from './Places.js'
import { SetupLine, SetupLoading, SetupPress, SetupSaid } from './SessionSetup.js'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const SHOP: ProjectSummary = { id: 'shop-1', path: '/home/me/shop', addedAt: '2026-01-01T00:00:00.000Z', name: 'shop' }
const LOGO: ProjectSummary = { id: 'blog-2', path: '/home/me/blog', addedAt: '2026-01-01T00:00:00.000Z', name: 'blog', label: 'My blog', color: '#2563eb', logo: 'data:image/png;base64,AAAA' }

const AGENT_LOGO = '<svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>'

/** A module's control in the "Agent" part: it says the model short after its agent's mark, and the account after a person's, for the button. */
function ModelControl({ say }: UiComposerControlProps) {
  useEffect(() => say({ words: 'Coding agent: Claude Code · Model: Opus 5.5 · Effort: Low · Account: Ada', short: [{ words: 'Opus 5.5 Low', logo: AGENT_LOGO }, { words: 'Ada', icon: UserRound }] }), [say])
  return <SetupSaid icon={<Bot aria-hidden />} label="Model" value="Opus 5.5" tip="The model" />
}

/** A module's list in the left column: its search, and two picks, one a project, one none. */
function ProjectsControl({ pickProject }: UiComposerControlProps) {
  const menu = useBoxMenu()
  if (!pickProject) return null
  return (
    <div>
      <input aria-label="Search projects" />
      <button type="button" onClick={() => (menu.close(), pickProject('shop-1'))}>
        pick shop
      </button>
      <span>{menu.open ? 'list open' : 'list shut'}</span>
    </div>
  )
}

const view = (id: string, at: MountedView<'composer.control'>['at'], View: MountedView<'composer.control'>['View']): MountedView<'composer.control'> => ({ place: 'composer.control', id, at, package: 'a-module', projects: [], computer: true, View })
const MODULES = mountedOf({ views: { 'composer.control': [view('model', 'agent', ModelControl), view('project', 'project', ProjectsControl)] } })

/** The model's control once it read how full the account is: the account's entry carries its share (#2674). */
function SharedControl({ say }: UiComposerControlProps) {
  useEffect(() => say({ words: 'Coding agent: Claude Code · Model: Opus 5.5 · Effort: Low · Account: Dani, 86% used', short: [{ words: 'Opus 5.5 Low', logo: AGENT_LOGO }, { words: 'Dani', icon: UserRound, share: 86.4 }] }), [say])
  return <SetupSaid icon={<Bot aria-hidden />} label="Model" value="Opus 5.5" tip="The model" />
}
const SHARED = mountedOf({ views: { 'composer.control': [view('model', 'agent', SharedControl)] } })

function renderMenu({ box = {}, lines = <span />, said = '', warn, busy = false, projects = [SHOP, LOGO], runOn, modules = MODULES }: { box?: Partial<ControlBox>; lines?: ReactNode; said?: string; warn?: boolean; busy?: boolean; projects?: ProjectSummary[]; runOn?: ReactNode; modules?: typeof MODULES } = {}) {
  const pickProject = vi.fn()
  const controls: ControlBox = { in: 'launcher', projectId: 'shop-1', options: {}, defaults: {}, onChange: () => {}, busy, pickProject, ...box }
  render(
    <ModulesContext.Provider value={modules}>
      <ShellProjectsContext.Provider value={projects}>
        <Box>
          {text => <BoxMenu setup={{ lines, said, warn }} controls={controls} busy={busy} runOn={runOn} text={text} />}
        </Box>
        <input aria-label="Elsewhere" />
      </ShellProjectsContext.Provider>
    </ModulesContext.Provider>,
  )
  return { pickProject }
}

/** The message box's text, as the Composer holds it: an editable element in what it hands the menu. */
function Box({ children }: { children: (text: React.RefObject<HTMLDivElement | null>) => ReactNode }) {
  const text = useRef<HTMLDivElement>(null)
  return (
    <>
      <div ref={text}>
        {/* jsdom has no `isContentEditable`: the tab stop makes it focusable there, as an editor is in a browser. */}
        <div contentEditable="true" suppressContentEditableWarning tabIndex={0} aria-label="Message" />
      </div>
      {children(text)}
    </>
  )
}

const button = () => screen.getByRole('button', { name: /^Session setup/ })
const popup = () => screen.getByRole('dialog', { name: 'Session setup', hidden: true })
const message = () => screen.getByLabelText('Message')

describe('the one button under the box', () => {
  test("says the project with its mark, each entry a module says with its own icon, and a gear; its name says the same", async () => {
    renderMenu()
    await waitFor(() => expect(button().textContent).toBe('SHshopOpus 5.5 LowAda'))
    expect(button().getAttribute('aria-label')).toBe('Session setup: shop · Opus 5.5 Low · Ada')
    // One icon an entry, and no dots between them (#2501): the model after its agent's mark, the account after a person's.
    const [model, account] = [...button().querySelectorAll('[data-said-entry]')]
    expect((model!.firstElementChild as HTMLElement).style.maskImage).toContain('data:image/svg+xml')
    expect(account!.querySelector('.lucide-user-round')).toBeTruthy()
    expect(button().textContent).not.toContain('·')
    expect(button().querySelector('.lucide-settings')).toBeTruthy()
    expect(button().querySelector('.lucide-chevron-down')).toBeTruthy()
  })

  test('an entry with a share has a ring filled that far in its icon\'s place, amber near full, and its share said in the button\'s name (#2674)', async () => {
    renderMenu({ modules: SHARED })
    await waitFor(() => expect(button().getAttribute('aria-label')).toBe('Session setup: shop · Opus 5.5 Low · Dani, 86% used'))
    const entry = [...button().querySelectorAll('[data-said-entry]')].at(-1)!
    expect(entry.querySelector('.lucide-user-round')).toBeNull()
    const ring = entry.querySelector('[data-share-ring]')!
    expect(ring.getAttribute('data-share-ring')).toBe('86')
    const fill = ring.querySelectorAll('circle')[1]!
    expect(fill.getAttribute('class')).toContain('stroke-warning')
    expect(Number(fill.getAttribute('stroke-dasharray')!.split(' ')[0])).toBeCloseTo(2 * Math.PI * 5 * 0.864)
    expect(button().textContent).toBe('SHshopOpus 5.5 LowDani')
  })

  test('a project with a logo is marked by it, and named by the name it was given', async () => {
    renderMenu({ box: { projectId: 'blog-2' } })
    await waitFor(() => expect(button().textContent).toBe('My blogOpus 5.5 LowAda'))
    expect(button().querySelector('img')!.getAttribute('src')).toBe(LOGO.logo)
  })

  test('in a session with no project, the project it has a copy of, by its logo and its name; with none, no project at all', async () => {
    renderMenu({ box: { in: 'session', agentId: 'a1', projectId: SESSIONS_ID, under: ['blog-2'], pickProject: undefined } })
    await waitFor(() => expect(button().textContent).toBe('My blogOpus 5.5 LowAda'))
    expect(button().querySelector('img')!.getAttribute('src')).toBe(LOGO.logo)
    cleanup()
    renderMenu({ box: { in: 'session', agentId: 'a1', projectId: SESSIONS_ID, pickProject: undefined } })
    await waitFor(() => expect(button().textContent).toBe('Opus 5.5 LowAda'))
    expect(button().querySelector('[data-project-mark]')).toBeNull()
  })

  test('a short project name is never cut on a narrow screen; a long one gives way with the rest', async () => {
    renderMenu()
    expect((await screen.findByText('shop')).className.split(' ')).toContain('shrink-0')
    cleanup()
    renderMenu({ projects: [{ ...SHOP, label: 'The shop of the whole company' }] })
    expect((await screen.findByText('The shop of the whole company')).className.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'truncate']))
  })

  test('with no project picked in the launcher, "Any projects", with its mark', async () => {
    renderMenu({ box: { projectId: SESSIONS_ID } })
    await waitFor(() => expect(button().textContent).toBe('Any projectsOpus 5.5 LowAda'))
    expect(button().querySelector('.lucide-sparkles')).toBeTruthy()
  })

  test("its hover says every line's words with the menu shut; in the warning's colour while a line needs a press; off while busy", async () => {
    renderMenu({ said: 'Auto off', warn: true })
    await waitFor(() => expect(button().textContent).toContain('Opus 5.5 Low'))
    expect((await hoverTooltip(button())).textContent).toBe('Coding agent: Claude Code · Model: Opus 5.5 · Effort: Low · Account: Ada · Auto off')
    expect(button().querySelector('.lucide-settings')!.getAttribute('class')).toContain('text-warning')
    cleanup()
    renderMenu({ busy: true })
    expect((button() as HTMLButtonElement).disabled).toBe(true)
  })

  test('opened from the keyboard, the menu holds the focus itself, not its search; Escape shuts it and gives the caret back to the box (#2983)', async () => {
    renderMenu()
    expect(screen.getByText('list shut')).toBeTruthy()
    await openMenu(button())
    expect(screen.getByText('list open')).toBeTruthy()
    expect(popup().hidden).toBe(false)
    await waitFor(() => expect(document.activeElement).toBe(popup()))
    fireEvent.keyDown(popup(), { key: 'Escape' })
    await waitFor(() => expect(button().getAttribute('aria-expanded')).toBe('false'))
    await waitFor(() => expect(document.activeElement).toBe(message()))
  })

  test('opened by a click, it leaves the caret in the box: the button and its presses take no focus, its search does; Escape shuts it and the caret stays (#2983)', async () => {
    renderMenu()
    message().focus()
    fireEvent.pointerDown(button(), { pointerType: 'mouse' })
    expect(fireEvent.mouseDown(button()), 'the button takes no focus').toBe(false)
    fireEvent.click(button(), { detail: 1 })
    await waitFor(() => expect(button().getAttribute('aria-expanded')).toBe('true'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(document.activeElement).toBe(message())
    expect(fireEvent.mouseDown(within(popup()).getByRole('button', { name: 'pick shop' })), 'a press takes no focus').toBe(false)
    expect(fireEvent.mouseDown(within(popup()).getByLabelText('Search projects')), 'the search takes it').toBe(true)
    fireEvent.keyDown(message(), { key: 'Escape' })
    await waitFor(() => expect(button().getAttribute('aria-expanded')).toBe('false'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(document.activeElement).toBe(message())
  })

  test('shut by its own button, it gives the caret back to the box too; shut by a press on another field, it leaves the focus there', async () => {
    renderMenu()
    await openMenu(button())
    await waitFor(() => expect(document.activeElement).toBe(popup()))
    fireEvent.click(button())
    await waitFor(() => expect(button().getAttribute('aria-expanded')).toBe('false'))
    await waitFor(() => expect(document.activeElement).toBe(message()))
    await openMenu(button())
    await waitFor(() => expect(document.activeElement).toBe(popup()))
    const elsewhere = screen.getByLabelText('Elsewhere')
    fireEvent.pointerDown(elsewhere)
    fireEvent.mouseDown(elsewhere)
    elsewhere.focus()
    fireEvent.pointerUp(elsewhere)
    fireEvent.mouseUp(elsewhere)
    fireEvent.click(elsewhere)
    await waitFor(() => expect(button().getAttribute('aria-expanded')).toBe('false'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(document.activeElement).toBe(elsewhere)
  })

  test('in the launcher: the project list at the left, a pick there moving the launcher, and the menu shut after it', async () => {
    const { pickProject } = renderMenu()
    await openMenu(button())
    const menu = popup()
    const left = within(menu).getByRole('button', { name: 'pick shop' })
    const agent = within(menu).getByRole('region', { name: 'Agent' })
    expect(left.compareDocumentPosition(agent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(menu.className).toContain('w-[47.5rem]')
    fireEvent.click(left)
    expect(pickProject).toHaveBeenCalledWith('shop-1')
    await waitFor(() => expect(button().getAttribute('aria-expanded')).toBe('false'))
    await waitFor(() => expect(document.activeElement).toBe(message()))
  })

  test('in a session: no project list, the menu the right column alone, and over the box', async () => {
    renderMenu({ box: { in: 'session', agentId: 'a1', pickProject: undefined } })
    await openMenu(button())
    expect(screen.queryByRole('button', { name: 'pick shop' })).toBeNull()
    expect(popup().className).toContain('w-[28rem]')
    expect(popup().closest('[data-side]')!.getAttribute('data-side')).toBe('top')
    // The project is fixed there, and still said.
    expect(button().textContent).toContain('shop')
  })

  test('over "Agent", on a band, what a module puts at the menu\'s head; no band where no module does', async () => {
    const Head = () => <SetupSaid icon={<Bot aria-hidden />} label="Agent profile" value="Default" tip="Here" />
    renderMenu({ modules: mountedOf({ views: { 'composer.control': [view('model', 'agent', ModelControl), view('profile', 'head', Head)] } }) })
    await openMenu(button())
    const line = await setupLine('Agent profile')
    expect(line.compareDocumentPosition(screen.getByRole('region', { name: 'Agent' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Agent' }).contains(line)).toBe(false)
  })

  test('"Agent" holds the agent\'s rows, "This session" the setup\'s, the caller\'s lines and "Runs on"', async () => {
    renderMenu({ lines: <SetupLine icon={<Bot aria-hidden />} label="When it finishes" value="Commit"><DropdownMenuItem>Open PR</DropdownMenuItem></SetupLine>, runOn: <SetupSaid icon={<Bot aria-hidden />} label="Runs on" value="This computer" tip="Here" /> })
    await openMenu(button())
    const agent = screen.getByRole('region', { name: 'Agent' })
    const session = screen.getByRole('region', { name: 'This session' })
    expect(within(agent).getByText('Model')).toBeTruthy()
    // The two parts are named for a screen reader alone: no title is in sight over either (#3111).
    expect(screen.queryByText('Agent')).toBeNull()
    expect(screen.queryByText('This session')).toBeNull()
    expect([...session.querySelectorAll('[data-setup-line]')].map(row => row.getAttribute('data-setup-line'))).toEqual(['When it finishes', 'Runs on'])
  })
})

describe('a menu still loading (#3147)', () => {
  test('a row whose picks are still being read is in its place, with a loading icon, and says so', async () => {
    renderMenu({ lines: <SetupLoading icon={<Bot aria-hidden />} label="Skills" /> })
    await openMenu(button())
    const row = document.querySelector('[data-setup-line="Skills"]')!
    expect(row.textContent).toBe('Skills: Loading…')
    expect(loadingLines()).toEqual(['Skills'])
    // Not drawn for the first 200ms, as a skeleton is not.
    expect(row.querySelector('.lucide-loader-circle')!.parentElement!.className).toContain('animate-skeleton-still')
  })

  test('while the modules are still coming in, one icon stands in for the list, whose lines still say their picks on the button', async () => {
    const { views } = MODULES
    renderMenu({ modules: mountedOf({ views, loaded: false }) })
    await openMenu(button())
    expect(screen.getByText('Loading…')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Agent', hidden: true }).closest('.hidden')).not.toBeNull()
    expect(button().textContent).toContain('Opus 5.5 Low')
    cleanup()
    renderMenu()
    await openMenu(button())
    expect(screen.queryByText('Loading…')).toBeNull()
    expect(screen.getByRole('region', { name: 'Agent' }).closest('.hidden')).toBeNull()
  })
})

describe('a row of the menu', () => {
  test('one that opens a list reads "Label: value", and its list opens from its pick', async () => {
    renderMenu({ lines: <SetupLine icon={<Bot aria-hidden />} label="Agent profile" value="Default"><DropdownMenuItem>Reviewer</DropdownMenuItem></SetupLine> })
    const line = await setupLine('Agent profile')
    expect(line.textContent).toBe('Agent profile: Default')
    expect(screen.queryByText('Reviewer')).toBeNull()
    await openMenu(await linePress('Agent profile'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Reviewer' }))
    // The row's own list shuts; the box's menu stays open.
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull())
    expect(button().getAttribute('aria-expanded')).toBe('true')
  })

  test('one a session keeps from its start is said, not offered, and says why it stays', async () => {
    renderMenu({ lines: <SetupSaid icon={<Bot aria-hidden />} label="Agent profile" value="Reviewer" tip="This session is on the agent profile Reviewer" /> })
    const line = await setupLine('Agent profile')
    expect(line.textContent).toBe('Agent profile: Reviewer. This session is on the agent profile Reviewer')
    expect(line.querySelector('button')).toBeNull()
    expect((await hoverTooltip(screen.getByText('Reviewer'))).textContent).toBe('This session is on the agent profile Reviewer')
  })

  test("one that is a press runs it, its value in the warning's colour", async () => {
    const onClick = vi.fn()
    renderMenu({ lines: <SetupPress icon={<Bot aria-hidden />} label="GitHub account" value="Add one…" onClick={onClick} /> })
    const press = await linePress('GitHub account')
    expect(press.className.split(' ')).toContain('text-warning')
    fireEvent.click(press)
    expect(onClick).toHaveBeenCalledOnce()
  })
})

describe('on a phone', () => {
  test('the same menu as a sheet from the bottom: the project list first, then the right column under it', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('48rem'), media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    renderMenu()
    await openMenu(button())
    const sheet = await screen.findByRole('dialog', { name: 'Session setup' })
    expect(sheet.getAttribute('data-overlay')).toBe('sheet')
    const left = within(sheet).getByRole('button', { name: 'pick shop' })
    const agent = within(sheet).getByRole('region', { name: 'Agent' })
    expect(left.compareDocumentPosition(agent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(left)
    await waitFor(() => expect(button().getAttribute('aria-expanded')).toBe('false'))
    // The box's text would bring up the keyboard over the page: the focus goes back to the button.
    await waitFor(() => expect(document.activeElement).toBe(button()))
  })
})
