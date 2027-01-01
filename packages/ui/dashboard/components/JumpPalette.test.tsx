import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { UiJumpResult } from '../module/places.js'
import type { ProjectSummary, Waiting } from '../../src/index.js'
import type { Route } from '../lib/route.js'

vi.mock('../lib/rpc.js', () => ({ rpc: () => async () => null }))

const { JumpPalette, openJump } = await import('./JumpPalette.js')
const { ModulesContext, mountedOf } = await import('../lib/use-modules.js')
const { Dialog } = await import('./ui/dialog.js')
const { phoneScreen } = await import('../test-utils.js')

/** What the module that lists the sessions answers, when the test says. */
let everySession: () => Promise<UiJumpResult[]>
/** A session as that module says it: done, unless `more` says otherwise. */
const session = (projectId: string, id: string, name: string, more: Partial<UiJumpResult> = {}): UiJumpResult => ({ name, projectId, opens: { session: id }, state: { mark: 'done', word: 'done' }, date: { label: 'Started', at: '2026-11-01T10:00:00Z' }, ...more })
/** What it says of one with a prompt: it is found by it, and its details say it. */
const asked = (prompt: string): Partial<UiJumpResult> => ({ also: [prompt], text: { heading: 'Asked', body: prompt } })

const SHOP = { id: 'shop', path: '/shop', addedAt: '2026-01-01T00:00:00.000Z', name: 'shop' }
const BLOG = { id: 'blog', path: '/blog', addedAt: '2026-01-01T00:00:00.000Z', name: 'blog' }

const WAITING: Waiting = { projectId: 'shop', projectName: 'shop', kind: 'waiting', module: 'ask', scope: 'session', session: 'r-ask', words: 'Needs answer', title: 'Pick a colour', mark: 'question' }

/** Every session there is, the last prompted first. */
const SESSIONS = [
  session('shop', 'r-cart', 'Cart page', { also: ['feat/cart', '#12', 'Keep the basket between visits'], note: '#12' }),
  session('shop', 'r-ask', 'Pick a colour'),
  session('blog', 'r-post', 'First post'),
]

let go: ReturnType<typeof vi.fn<(to: Route) => void>>

type Finder = import('../lib/use-modules.js').MountedOption<'jump.places'>
/** The module that lists the sessions (the logs module), on in both projects and in the sessions with none, beside `others`. */
const LISTS: Finder = { place: 'jump.places', id: 'sessions', label: 'Sessions', recent: true, list: () => everySession(), package: '@openagt/logs', module: 'logs', projects: ['shop', 'blog'], sessions: true }
/** The module that lists the tickets, on in both projects. */
const ticketsFinder = (list: Finder['list'], more: Partial<Finder> = {}): Finder => ({ place: 'jump.places', id: 'tickets', label: 'Tickets', list, package: '@openagt/tickets', module: 'tickets', projects: ['shop', 'blog'], ...more })
const ticket = (projectId: string, file: string, name: string, more: Partial<UiJumpResult> = {}): UiJumpResult => ({ name, also: [file], projectId, opens: { page: 'tickets', path: [file] }, ...more })
const withSessions = (others: Finder[] = []) => mountedOf({ options: { 'jump.places': [LISTS, ...others] } })
const LISTED = withSessions()

function draw(props: Partial<Parameters<typeof JumpPalette>[0]> = {}) {
  return render(
    <ModulesContext.Provider value={LISTED}>
      <JumpPalette
        waiting={[WAITING]}
        pages={[{ segment: 'tickets', label: 'Tickets' }]}
        projects={[SHOP, BLOG]}
        scope={null}
        here={{ projectId: null, sessionId: null }}
        hrefOf={to => `/${to.projectId ?? ''}${to.sessionId ? `/${to.sessionId}` : ''}${to.page ? to.page : ''}`}
        go={go}
        {...props}
      />
    </ModulesContext.Provider>,
  )
}

/** Opens the jump, with what its modules answer at once drawn: on a slow computer that comes after the jump itself (#3211). */
const openedJump = () => act(async () => openJump())

/** The groups shown, each with its rows' names. */
function shown(): Record<string, string[]> {
  const listbox = screen.getByRole('listbox')
  return Object.fromEntries(
    within(listbox)
      .getAllByRole('group')
      .map(group => [group.getAttribute('aria-labelledby') && document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent, within(group).queryAllByRole('option').map(option => option.querySelector('[data-name]')?.textContent)]),
  )
}

/** Each column's groups, by their headings, beyond a phone: the places' on the left, the recent results' in the middle. */
function columnsShown(): Record<string, (string | null)[]> {
  return Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>('[data-column]')].map(column => [column.dataset.column, within(column).queryAllByRole('group').map(group => document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent ?? null)]),
  )
}

/** The window as a wide screen lays it out: the places' column at the left, the sessions' beside it, each row 40 under the one before. */
function laidOut(): () => void {
  const was = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const column = this.closest<HTMLElement>('[data-column]')
    const left = column?.dataset.column === 'recent' ? 400 : 0
    const top = this.getAttribute('role') === 'option' && column ? [...column.querySelectorAll('[role="option"]')].indexOf(this) * 40 : 0
    return { left, top, width: 400, height: 36, right: left + 400, bottom: top + 36, x: left, y: top, toJSON: () => ({}) } as DOMRect
  }
  return () => {
    HTMLElement.prototype.getBoundingClientRect = was
  }
}

beforeEach(() => {
  go = vi.fn<(to: Route) => void>()
  everySession = async () => SESSIONS
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the jump', () => {
  test('⌘K or Ctrl+K opens it, the message box too, and it is a combo box over a list that says how many it holds', async () => {
    draw()
    const box = document.body.appendChild(Object.defineProperty(document.createElement('div'), 'isContentEditable', { value: true }))
    fireEvent.keyDown(box, { key: 'k', ctrlKey: true })
    // The field has the caret as it is drawn, not a frame later: a letter typed straight after the press is the jump's, never the box's behind it.
    const input = screen.getByRole('combobox', { name: 'Jump to' })
    expect(document.activeElement).toBe(input)
    expect(screen.getByRole('listbox')).toBeTruthy()
    await waitFor(() => expect(screen.getAllByRole('status')[0]!.textContent).toMatch(/^8 places/))
    box.remove()
  })

  test('nothing found is said once every module answered, or could not: until then it is still looking', async () => {
    let answer = (_: UiJumpResult[]) => {}
    const tickets = ticketsFinder(() => new Promise(resolve => (answer = resolve)))
    const refused = ticketsFinder(() => Promise.reject(new Error('no')), { id: 'other' })
    render(
      <ModulesContext.Provider value={withSessions([tickets, refused])}>
        <JumpPalette waiting={[]} pages={[]} projects={[SHOP]} scope={null} here={{ projectId: null, sessionId: null }} hrefOf={() => '/'} go={go} />
      </ModulesContext.Provider>,
    )
    await openedJump()
    fireEvent.change(screen.getByRole('combobox', { name: 'Jump to' }), { target: { value: 'dark' } })
    expect(await screen.findByText('Still looking…')).toBeTruthy()
    expect(screen.queryByText(/Nothing matches/)).toBeNull()
    await act(async () => answer([]))
    expect(await screen.findByText('Nothing matches “dark”')).toBeTruthy()
  })

  test('Shift with Home or End selects what is typed, as in any field; alone, each goes to an end of the list', async () => {
    draw()
    await openedJump()
    const input = screen.getByRole('combobox', { name: 'Jump to' })
    for (const key of ['Home', 'End']) {
      expect(fireEvent.keyDown(input, { key, shiftKey: true }), `Shift+${key} is the field's`).toBe(true)
      expect(fireEvent.keyDown(input, { key }), `${key} is the list's`).toBe(false)
    }
  })

  test('empty, it lists the picked project’s recent sessions, one waiting on human among them, then every project, what else waits on you and the pages', async () => {
    const elsewhere: Waiting = { ...WAITING, projectId: 'blog', projectName: 'blog', session: 'r-post', title: 'Name the post' }
    draw({ scope: 'shop', waiting: [WAITING, elsewhere] })
    await openedJump()
    await screen.findByRole('listbox')
    expect(shown()).toEqual({
      'Recent sessions': ['Cart page', 'Pick a colour'],
      Projects: ['shop', 'blog'],
      'Waiting on human': ['Name the post'],
      Pages: ['Overview', 'Tickets', 'Settings'],
    })
    // The one waiting is drawn as it waits, among the recent ones too.
    expect(screen.getByRole('option', { name: /Pick a colour/ }).textContent).toContain('Needs answer')
  })

  test('the recent sessions and the projects have short keys: the index of each session, each project’s first letter, else the letters on its mark, no older project has', async () => {
    const vike = { id: 'vike', path: '/vike', addedAt: '2026-01-01T00:00:00.000Z', name: 'vike' }
    const fork = { id: 'oa-fork', path: '/fork', addedAt: '2026-03-01T00:00:00.000Z', name: 'openagent-fork' }
    const oa = { id: 'oa', path: '/oa', addedAt: '2026-02-01T00:00:00.000Z', name: 'openagent' }
    draw({ waiting: [], projects: [vike, fork, oa] })
    await openedJump()
    await screen.findByRole('listbox')
    const key = (name: RegExp) => screen.getByRole('option', { name }).querySelector('kbd kbd')?.textContent
    expect([key(/Cart page/), key(/Pick a colour/), key(/First post/)]).toEqual(['0', '1', '2'])
    // The fork was added after openagent: `o` is openagent's, and the fork's the letters on its mark.
    expect([key(/^vike/), key(/^openagent-fork/), key(/^openagent(?!-)/)]).toEqual(['v', 'of', 'o'])
  })

  test('a short key typed is the first row, ahead of what its words find, and Enter goes there', async () => {
    const vike = { id: 'vike', path: '/vike', addedAt: '2026-01-01T00:00:00.000Z', name: 'vike' }
    everySession = async () => [session('shop', 'r-move', 'Move the cart'), session('shop', 'r-two', 'Second thing')]
    draw({ waiting: [], projects: [SHOP, vike] })
    await openedJump()
    const input = await screen.findByRole('combobox')
    fireEvent.change(input, { target: { value: 'v' } })
    // "Move the cart" has a v too, and its group comes first when nothing is typed; vike's Plugins is found by its project's name.
    expect(shown()).toEqual({ Projects: ['vike'], 'Recent sessions': ['Move the cart'], Pages: ['Overview'], Settings: ['Plugins'] })
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0]!.id)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(go).toHaveBeenCalledWith({ projectId: null, sessionId: null, scope: 'vike' })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    await openedJump()
    const again = await screen.findByRole('combobox')
    fireEvent.change(again, { target: { value: '1' } })
    expect(shown()).toEqual({ 'Recent sessions': ['Second thing'] })
    fireEvent.keyDown(again, { key: 'Enter' })
    expect(go).toHaveBeenLastCalledWith({ projectId: 'shop', sessionId: 'r-two' })
  })

  test('the letters on a project’s mark go to it too, though its row shows its first letter (#2782)', async () => {
    const playground = { id: 'tp', path: '/tp', addedAt: '2026-01-01T00:00:00.000Z', name: 'telefunc-playground' }
    everySession = async () => []
    draw({ waiting: [], projects: [SHOP, playground] })
    await openedJump()
    const input = await screen.findByRole('combobox')
    fireEvent.change(input, { target: { value: 'tp' } })
    expect(shown()).toEqual({ Projects: ['telefunc-playground'] })
    // Its row shows the key it has, not the letters typed.
    expect(screen.getByRole('option', { name: /telefunc-playground/ }).querySelector('kbd kbd')?.textContent).toBe('t')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(go).toHaveBeenCalledWith({ projectId: null, sessionId: null, scope: 'tp' })
  })

  test('with a project picked, a session with no project is listed where it has a copy of it, and nowhere else', async () => {
    everySession = async () => [session('session', 's-shop', 'Copy of the shop', { under: ['shop'] }), session('session', 's-none', 'Of no project'), session('blog', 'r-post', 'First post')]
    draw({ waiting: [], scope: 'shop' })
    await openedJump()
    const input = await screen.findByRole('combobox')
    await waitFor(() => expect(shown()['Recent sessions']).toEqual(['Copy of the shop']))
    fireEvent.change(input, { target: { value: 'o' } })
    expect(shown()['Recent sessions']).toEqual(['Copy of the shop'])
    expect(shown().Sessions).toBeUndefined()
    fireEvent.click(screen.getByRole('option', { name: /Copy of the shop/ }))
    expect(go).toHaveBeenCalledWith({ projectId: 'session', sessionId: 's-shop' })
  })

  test('where no module lists the sessions, it finds none, and still lists what waits on the person', async () => {
    render(<JumpPalette waiting={[WAITING]} pages={[]} projects={[SHOP]} scope={null} here={{ projectId: null, sessionId: null }} hrefOf={() => '/'} go={go} />)
    await openedJump()
    const input = await screen.findByRole('combobox')
    expect(shown()).toEqual({ 'Waiting on human': ['Pick a colour'], Projects: ['shop'], Pages: ['Overview', 'Settings'] })
    fireEvent.change(input, { target: { value: 'cart' } })
    expect(screen.getByText('Nothing matches “cart”')).toBeTruthy()
  })

  test('a session keeps its key while the jump is open, whatever the read of its opening brings', async () => {
    draw({ waiting: [] })
    await act(async () => {})
    everySession = async () => [session('blog', 'r-new', 'Brand new'), ...SESSIONS]
    await openedJump()
    const input = await screen.findByRole('combobox')
    await act(async () => {})
    fireEvent.change(input, { target: { value: '0' } })
    expect(shown()['Recent sessions']).toEqual(['Cart page'])
  })

  test('the recent sessions’ heading says whose they are: the picked project’s, else every project’s', async () => {
    draw({ scope: 'shop' })
    await openedJump()
    await screen.findByRole('listbox')
    expect(document.querySelector('[data-whose] > :last-child')?.textContent).toBe('shop')
    expect(document.querySelector('[data-whose] [data-project-mark]')).not.toBeNull()
    cleanup()
    draw()
    await openedJump()
    await screen.findByRole('listbox')
    expect(document.querySelector('[data-whose]')?.textContent).toBe('All projects')
  })

  test('a session waiting on human is marked in the colour of what it needs, as the sidebar marks it: a request to merge green, a question amber', async () => {
    const merge: Waiting = { ...WAITING, module: 'github', session: 'r-cart', words: 'Needs merge', title: 'Cart page', mark: 'pull-request' }
    draw({ waiting: [WAITING, merge] })
    await openedJump()
    const list = await screen.findByRole('listbox')
    const row = (name: string) => within(list).getByRole('option', { name: new RegExp(name) })
    expect(row('Cart page').querySelector('.text-success')).not.toBeNull()
    expect(row('Cart page').querySelector('.text-warning')).toBeNull()
    expect(row('Pick a colour').querySelector('.text-warning')).not.toBeNull()
  })

  test('the sessions last opened come first among the recent ones, and the one on the page is not among them', async () => {
    draw({ here: { projectId: 'blog', sessionId: 'r-post' } })
    cleanup()
    draw({ waiting: [], here: { projectId: 'shop', sessionId: 'r-cart' } })
    await openedJump()
    await screen.findByRole('listbox')
    expect(shown()['Recent sessions']).toEqual(['First post', 'Pick a colour'])
  })

  test('typed into, a session is found by its title, its branch, its pull request’s number and title, the best match first', async () => {
    draw()
    await openedJump()
    const input = await screen.findByRole('combobox')
    fireEvent.change(input, { target: { value: 'cart' } })
    expect(shown()).toEqual({ 'Recent sessions': ['Cart page'] })
    fireEvent.change(input, { target: { value: 'feat/' } })
    expect(shown()).toEqual({ 'Recent sessions': ['Cart page'] })
    fireEvent.change(input, { target: { value: '#12' } })
    expect(shown()).toEqual({ 'Recent sessions': ['Cart page'] })
    fireEvent.change(input, { target: { value: 'basket' } })
    expect(shown()).toEqual({ 'Recent sessions': ['Cart page'] })
    fireEvent.change(input, { target: { value: 'p' } })
    // "Pick a colour" starts with it, "Cart page" has it at a word's start, "First post" too, "shop" inside a word;
    // Settings' Plugins, then each project's, then the entries with a p inside.
    expect(shown()).toEqual({ 'Recent sessions': ['Pick a colour', 'Cart page', 'First post'], Projects: ['shop'], Settings: ['Plugins', 'Plugins', 'Plugins', 'Appearance', 'Updates'] })
    fireEvent.change(input, { target: { value: 'nothing like it' } })
    expect(screen.getByText('Nothing matches “nothing like it”')).toBeTruthy()
  })

  test('each row leads with its mark, a session its state and a page its icon, and what was typed stands out in its name', async () => {
    draw()
    await openedJump()
    const input = await screen.findByRole('combobox')
    fireEvent.change(input, { target: { value: 'pa ca' } })
    const cart = screen.getByRole('option', { name: /Cart page/ })
    expect([...cart.querySelectorAll('strong')].map(found => found.textContent)).toEqual(['Ca', 'pa'])
    // A session's hexagon, not an icon.
    expect(cart.querySelector('svg')).toBeTruthy()
    expect(cart.querySelector('svg.lucide')).toBeNull()
    fireEvent.change(input, { target: { value: 'tick' } })
    const tickets = screen.getByRole('option', { name: /Tickets/ })
    expect(tickets.querySelector('svg.lucide')).toBeTruthy()
  })

  test('a session is found by the words of the prompt it was started with, one older than the recent ones under Sessions', async () => {
    const recent = [session('shop', 'r-cart', 'Cart page', asked('Make a cart')), ...['a', 'b', 'c', 'd'].map(id => session('shop', id, `Other thing ${id}`))]
    everySession = async () => [...recent, session('shop', 'r-org', 'Organizer event management area', asked('Add an organizer area where organizers add and edit their own events'))]
    draw({ waiting: [] })
    await openedJump()
    const input = await screen.findByRole('combobox')
    await act(async () => {})
    fireEvent.change(input, { target: { value: 'organizers add' } })
    expect(shown()).toEqual({ Sessions: ['Organizer event management area'] })
    // A recent one, by its prompt too: among the recent ones.
    fireEvent.change(input, { target: { value: 'make a' } })
    expect(shown()).toEqual({ 'Recent sessions': ['Cart page'] })
  })

  test("what a module finds is listed under its heading for something typed, in the picked project, and opens its page there: a project's tickets", async () => {
    const askedIn: (readonly string[])[] = []
    const list = vi.fn(async (_host: unknown, projectIds: readonly string[]) => {
      askedIn.push(projectIds)
      return [ticket('shop', 'seat.md', 'Venues with a seat map: pick your seat'), ticket('blog', 'post.md', 'A seat in the blog')]
    })
    const modules = withSessions([ticketsFinder(list)])
    everySession = async () => [session('shop', 'r-seat', 'Seat map venue ticket')]
    render(
      <ModulesContext.Provider value={modules}>
        <JumpPalette waiting={[]} pages={[]} projects={[SHOP, BLOG]} scope="shop" here={{ projectId: null, sessionId: null }} hrefOf={() => '/'} go={go} />
      </ModulesContext.Provider>,
    )
    await openedJump()
    const input = await screen.findByRole('combobox')
    await waitFor(() => expect(list).toHaveBeenCalled())
    // Every project it is on in, read once as the page came up and once at the opening: the jump keeps those of the picked one.
    expect(askedIn).toEqual([['shop', 'blog'], ['shop', 'blog']])
    fireEvent.change(input, { target: { value: 'seat' } })
    await waitFor(() => expect(shown()).toEqual({ 'Recent sessions': ['Seat map venue ticket'], Tickets: ['Venues with a seat map: pick your seat'] }))
    fireEvent.click(screen.getByRole('option', { name: /pick your seat/ }))
    expect(go).toHaveBeenCalledWith({ projectId: null, sessionId: null, page: 'tickets', pagePath: ['seat.md'], scope: 'shop' })
  })

  test('Settings is among the pages, and its entries are found once something is typed: the person’s, and each project’s by its name too (#2845)', async () => {
    draw({ waiting: [] })
    await openedJump()
    const input = await screen.findByRole('combobox')
    expect(shown().Pages).toEqual(['Overview', 'Tickets', 'Settings'])
    expect(shown().Settings).toBeUndefined()
    fireEvent.change(input, { target: { value: 'acc' } })
    expect(shown()).toEqual({ Settings: ['Accounts'] })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(go).toHaveBeenLastCalledWith({ projectId: null, sessionId: null, settings: 'accounts' })
    await openedJump()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'blog plug' } })
    expect(shown()).toEqual({ Settings: ['Plugins'] })
    expect(screen.getByRole('option', { name: /Plugins/ }).textContent).toContain('blog')
    fireEvent.click(screen.getByRole('option', { name: /Plugins/ }))
    expect(go).toHaveBeenLastCalledWith({ projectId: null, sessionId: null, settings: 'plugins', settingsItem: 'blog' })
    await openedJump()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'sett' } })
    fireEvent.click(screen.getByRole('option', { name: /^Settings/ }))
    expect(go).toHaveBeenLastCalledWith({ projectId: null, sessionId: null, settings: '' })
  })

  test('with a project picked, only its tabs of Settings are listed, beside the person’s entries (#2845)', async () => {
    draw({ waiting: [], scope: 'shop' })
    await openedJump()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'plug' } })
    expect(shown()).toEqual({ Settings: ['Plugins', 'Plugins'] })
    expect(screen.getAllByRole('option').map(option => option.textContent?.includes('shop'))).toEqual([false, true])
  })

  test('every repo is listed under the projects, in their column: one in a project opens that project, one that is not is offered to be added, and once added the page goes to it', async () => {
    const repos = vi.fn(async () => ({
      repos: [
        { folder: '/code/notes', label: 'notes', address: 'github.com/me/notes' },
        { address: 'github.com/me/notes', label: 'me/notes' },
        { address: 'github.com/me/shop', label: 'me/shop' },
        { address: 'github.com/me/far', label: 'me/far', private: true as const },
      ],
    }))
    const asked: unknown[] = []
    const Panel = (props: { folder?: string; address?: string; onAdded: (path: string) => void; onClose: () => void }) => {
      asked.push({ folder: props.folder, address: props.address })
      return <button onClick={() => props.onAdded('/code/notes')}>Add it</button>
    }
    const modules = mountedOf({
      options: {
        'project.repos': [{ place: 'project.repos', id: 'repos', label: 'Repos', repos, package: '@openagt/projects', module: 'projects', projects: ['shop'] }],
        'project.add': [{ place: 'project.add', id: 'add', Panel, package: '@openagt/projects', module: 'projects', projects: ['shop'] }],
      },
    })
    const shop = { ...SHOP, remote: 'github.com/me/shop', repos: ['github.com/vikejs/vike'] }
    const palette = (projects: ProjectSummary[]) => (
      <ModulesContext.Provider value={modules}>
        <JumpPalette waiting={[]} pages={[]} projects={projects} scope={null} here={{ projectId: null, sessionId: null }} hrefOf={to => `/${to.projectId ?? to.scope ?? ''}`} go={go} />
      </ModulesContext.Provider>
    )
    const view = render(palette([shop, BLOG]))
    await openedJump()
    await screen.findByRole('listbox')
    // An address a project has, or a folder here has, is listed once.
    await waitFor(() => expect(shown().Repos).toEqual(['me/shop', 'vikejs/vike', 'notes', 'me/far']))
    expect(columnsShown().places).toEqual(['Projects', 'Pages', 'Repos'])
    expect(screen.getByRole('option', { name: /vikejs\/vike/ }).getAttribute('href')).toBe('/shop')
    const input = screen.getByRole('combobox')
    fireEvent.change(input, { target: { value: 'vike' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(go).toHaveBeenCalledWith({ projectId: null, sessionId: null, scope: 'shop' })
    await openedJump()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'notes' } })
    const notes = screen.getByRole('option', { name: /notes/ })
    expect(notes.textContent).toContain('Add as a project')
    fireEvent.click(notes)
    expect(asked.at(-1)).toEqual({ folder: '/code/notes', address: undefined })
    fireEvent.click(await screen.findByRole('button', { name: 'Add it' }))
    expect(go).toHaveBeenCalledTimes(1)
    // The projects read again have it: the page goes to it.
    const notesProject = { id: 'notes', path: '/code/notes', addedAt: '2026-12-01T00:00:00.000Z', name: 'notes' }
    view.rerender(palette([shop, BLOG, notesProject]))
    expect(go).toHaveBeenLastCalledWith({ projectId: null, sessionId: null, scope: 'notes' })
  })

  test('a repository’s address pasted, or a page’s of it, finds its repo; one no row has is offered to be added by what was pasted (#2684)', async () => {
    const repos = vi.fn(async () => ({ repos: [{ address: 'github.com/me/far', label: 'me/far' }] }))
    const asked: unknown[] = []
    const Panel = (props: { folder?: string; address?: string }) => {
      asked.push({ folder: props.folder, address: props.address })
      return null
    }
    const modules = mountedOf({
      options: {
        'project.repos': [{ place: 'project.repos', id: 'repos', label: 'Repos', repos, package: '@openagt/projects', module: 'projects', projects: ['shop'] }],
        'project.add': [{ place: 'project.add', id: 'add', Panel, package: '@openagt/projects', module: 'projects', projects: ['shop'] }],
      },
    })
    render(
      <ModulesContext.Provider value={modules}>
        <JumpPalette waiting={[]} pages={[]} projects={[{ ...SHOP, remote: 'github.com/me/shop' }]} scope={null} here={{ projectId: null, sessionId: null }} hrefOf={to => `/${to.projectId ?? to.scope ?? ''}`} go={go} />
      </ModulesContext.Provider>,
    )
    await openedJump()
    const input = await screen.findByRole('combobox')
    await waitFor(() => expect(shown().Repos).toEqual(['me/shop', 'me/far']))
    fireEvent.change(input, { target: { value: 'https://github.com/Me/Shop/pull/3' } })
    expect(shown()).toEqual({ Repos: ['me/shop'] })
    fireEvent.change(input, { target: { value: 'git@github.com:me/far.git' } })
    expect(shown()).toEqual({ Repos: ['me/far'] })
    fireEvent.change(input, { target: { value: 'https://github.com/vikejs/vike-react' } })
    expect(shown()).toEqual({ Repos: ['vikejs/vike-react'] })
    expect(screen.getByRole('option', { name: /vike-react/ }).textContent).toContain('Add as a project')
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(asked.at(-1)).toEqual({ folder: undefined, address: 'https://github.com/vikejs/vike-react' }))
    expect(go).not.toHaveBeenCalled()
  })

  test('every other session is read as it opens, and what it adds comes under what is shown, never among it', async () => {
    let answer: (sessions: UiJumpResult[]) => void = () => {}
    // Five recent ones, and a sixth, read as the page came up.
    const found = [...['a', 'b', 'c', 'd', 'e'].map(id => (session('shop', id, `Other thing ${id}`))), session('shop', 'r-old', 'An old post')]
    everySession = async () => found
    draw({ waiting: [] })
    await act(async () => {})
    everySession = () => new Promise(resolve => (answer = resolve))
    await openedJump()
    const input = await screen.findByRole('combobox')
    fireEvent.change(input, { target: { value: 'post' } })
    expect(shown()).toEqual({ Sessions: ['An old post'] })
    await act(async () => answer([session('blog', 'r-new', 'Post about posts'), ...found]))
    // Read while "post" stood: under it, though it matches better.
    expect(shown()).toEqual({ Sessions: ['An old post', 'Post about posts'] })
    fireEvent.change(input, { target: { value: 'post ' } })
    expect(shown()).toEqual({ Sessions: ['Post about posts', 'An old post'] })
  })

  test('a thousand sessions are ranked in the frame of the key, and a group shows its first twenty with how many more match', async () => {
    everySession = async () => Array.from({ length: 1000 }, (_, at) => session('shop', `r${at}`, `Run number ${at}`))
    draw()
    await openedJump()
    const input = await screen.findByRole('combobox')
    // The read is in.
    await act(async () => {})
    fireEvent.change(input, { target: { value: 'run num' } })
    // Nothing is awaited: the thousand are ranked in the key's own task, and twenty rows are drawn, beside the five recent ones.
    expect(shown().Sessions).toHaveLength(20)
    expect(screen.getByText('975 more: keep typing')).toBeTruthy()
  })

  test('beyond a phone the places to go to are a column, the sessions another, the highlight on the first session; a project’s key typed puts its column first (#2781, #2965)', async () => {
    draw()
    await openedJump()
    const input = await screen.findByRole('combobox')
    expect(columnsShown()).toEqual({ recent: ['Recent sessions'], places: ['Projects', 'Pages'] })
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: /Cart page/ }).id)
    fireEvent.change(input, { target: { value: 'b' } })
    expect(Object.keys(columnsShown())).toEqual(['places', 'recent'])
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getByRole('option', { name: /^blog/ }).id)
  })

  test('it is opaque on every screen: nothing of the page under it shows through (#2974)', async () => {
    draw()
    await openedJump()
    const popup = await screen.findByRole('dialog', { name: 'Jump to' })
    const classes = popup.className.split(' ')
    expect(classes).toEqual(expect.arrayContaining(['max-md:bg-card', 'md:bg-card']))
    expect(popup.className).not.toMatch(/bg-card\/|backdrop-blur/)
  })

  test('what is typed lists the pages, Settings’ entries and what a module finds in the left column; a column nothing is found in is not drawn, and ← and → then move the caret (#2965)', async () => {
    const list = vi.fn(async () => [ticket('shop', 'updates.md', 'Updates of the cart')])
    const modules = withSessions([ticketsFinder(list)])
    everySession = async () => [session('shop', 'r-stop', 'Update stop shown in chat')]
    render(
      <ModulesContext.Provider value={modules}>
        <JumpPalette waiting={[]} pages={[]} projects={[SHOP, BLOG]} scope={null} here={{ projectId: null, sessionId: null }} hrefOf={() => '/'} go={go} />
      </ModulesContext.Provider>,
    )
    await openedJump()
    const input = await screen.findByRole('combobox')
    await waitFor(() => expect(list).toHaveBeenCalled())
    fireEvent.change(input, { target: { value: 'update' } })
    await waitFor(() => expect(columnsShown()).toEqual({ recent: ['Recent sessions'], places: ['Settings', 'Tickets'] }))
    expect(shown()).toEqual({ 'Recent sessions': ['Update stop shown in chat'], Settings: ['Updates'], Tickets: ['Updates of the cart'] })
    // Found among the sessions alone: their column alone.
    fireEvent.change(input, { target: { value: 'stop shown' } })
    expect(columnsShown()).toEqual({ recent: ['Recent sessions'] })
    expect(fireEvent.keyDown(input, { key: 'ArrowLeft' })).toBe(true)
    // Found among the places alone: theirs alone.
    fireEvent.change(input, { target: { value: 'acc' } })
    expect(columnsShown()).toEqual({ places: ['Settings'] })
  })

  test('← and → take the highlight to the row beside it in the other column; on a phone they move the caret (#2781)', async () => {
    const undo = laidOut()
    try {
      draw()
      await openedJump()
      const input = await screen.findByRole('combobox')
      const on = () => document.getElementById(input.getAttribute('aria-activedescendant') ?? '')?.querySelector('[data-name]')?.textContent
      expect(on()).toBe('Cart page')
      fireEvent.keyDown(input, { key: 'ArrowLeft' })
      expect(on()).toBe('shop')
      fireEvent.keyDown(input, { key: 'ArrowLeft' })
      expect(on()).toBe('shop')
      fireEvent.keyDown(input, { key: 'ArrowRight' })
      expect(on()).toBe('Cart page')
      // The second session's neighbour is the second project, at its height.
      fireEvent.keyDown(input, { key: 'ArrowDown' })
      fireEvent.keyDown(input, { key: 'ArrowLeft' })
      expect(on()).toBe('blog')
      const caret = fireEvent.keyDown(input, { key: 'ArrowRight' })
      expect(caret).toBe(false)
      cleanup()
      const backToWide = phoneScreen()
      try {
        draw()
        await openedJump()
        const field = await screen.findByRole('combobox')
        expect(fireEvent.keyDown(field, { key: 'ArrowLeft' })).toBe(true)
        expect(document.getElementById(field.getAttribute('aria-activedescendant') ?? '')?.querySelector('[data-name]')?.textContent).toBe('Cart page')
      } finally {
        backToWide()
      }
    } finally {
      undo()
    }
  })

  test('the details say what the highlighted row is: a session’s state, project, branch, pull request, what it asks and what it was asked; a project’s newest sessions (#2781)', async () => {
    const asking: Waiting = { ...WAITING, detail: 'Red or blue for the basket button?' }
    everySession = async () => [
      session('shop', 'r-cart', 'Cart page', { ...asked('Move the cart to a page of its own'), facts: [{ label: 'Branch', text: 'feat/cart', code: true }, { label: 'Pull request', text: '#12 · Keep the basket between visits' }] }),
      session('shop', 'r-ask', 'Pick a colour', { state: { mark: 'waiting', word: 'needs answer' } }),
    ]
    draw({ waiting: [asking] })
    await openedJump()
    const input = await screen.findByRole('combobox')
    const details = () => document.querySelector('[data-details]')?.textContent ?? ''
    expect(details()).toMatch(/^DoneStarted .+Cart pageProjectSshopBranchfeat\/cartPull request#12 · Keep the basket between visitsAskedMove the cart to a page of its own$/)
    expect(document.querySelector('[data-details] .font-mono')?.textContent).toBe('feat/cart')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(details()).toContain('Needs answer')
    expect(details()).toContain('Waiting on humanRed or blue for the basket button?')
    fireEvent.change(input, { target: { value: 'shop' } })
    // The highlight keeps its place, on the second row: shop's Plugins, an entry of Settings.
    expect(details()).toBe('PluginsProjectSshopInSettingsPress Enter to open it.')
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(details()).toContain('Newest sessions')
    expect(details()).toContain('1 waiting on human')
    expect(details()).toMatch(/To open it, type\s*s\s*then Enter\./)
  })

  test('a module says all its results say, whatever they are: a mark or an icon, a note on the row, and the details (#3186)', async () => {
    const Star = ({ className }: { className?: string }) => <svg data-star className={className} />
    const list = async () => [
      ticket('shop', 'refund.md', 'Refund a seat', { state: { mark: 'queued', word: 'queued' }, note: 'P8', facts: [{ label: 'Priority', text: '8' }], text: { heading: 'Summary', body: 'Give the money back' } }),
      ticket('shop', 'refuse.md', 'Refuse a seat', { icon: Star, date: { label: 'Closed', at: '2026-11-01T10:00:00Z' } }),
    ]
    render(
      <ModulesContext.Provider value={mountedOf({ options: { 'jump.places': [ticketsFinder(list)] } })}>
        <JumpPalette waiting={[]} pages={[]} projects={[SHOP]} scope={null} here={{ projectId: null, sessionId: null }} hrefOf={() => '/'} go={go} />
      </ModulesContext.Provider>,
    )
    await act(async () => {})
    await openedJump()
    const input = await screen.findByRole('combobox')
    await act(async () => {})
    // Not `recent`: only for something typed.
    expect(shown().Tickets).toBeUndefined()
    fireEvent.change(input, { target: { value: 'seat' } })
    const details = () => document.querySelector('[data-details]')?.textContent ?? ''
    expect(screen.getByRole('option', { name: /Refund/ }).textContent).toContain('P8')
    expect(details()).toBe('QueuedRefund a seatProjectSshopPriority8SummaryGive the money back')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: /Refuse/ }).querySelector('[data-star]')).not.toBeNull()
    expect(details()).toMatch(/^Closed .+Refuse a seatProjectSshopPress Enter to open it\.$/)
  })

  test('the recent results of any module are listed before anything is typed, each with a key of its own, in the middle column, and a project’s details list its newest (#3186)', async () => {
    const at = (day: number) => ({ date: { label: 'Added', at: `2026-11-0${day}T10:00:00Z` } })
    const list = async () => [ticket('shop', 'old.md', 'Old one', at(1)), ticket('shop', 'new.md', 'New one', { ...at(2), state: { mark: 'working', word: 'working' } })]
    render(
      <ModulesContext.Provider value={withSessions([ticketsFinder(list, { recent: true })])}>
        <JumpPalette waiting={[]} pages={[]} projects={[SHOP, BLOG]} scope="shop" here={{ projectId: null, sessionId: null }} hrefOf={() => '/'} go={go} />
      </ModulesContext.Provider>,
    )
    await act(async () => {})
    await openedJump()
    const input = await screen.findByRole('combobox')
    await act(async () => {})
    expect(shown()).toEqual({ 'Recent sessions': ['Cart page', 'Pick a colour'], 'Recent tickets': ['Old one', 'New one'], Projects: ['shop', 'blog'], Pages: ['Overview', 'Settings'] })
    expect(columnsShown().recent).toEqual(['Recent sessions', 'Recent tickets'])
    fireEvent.change(input, { target: { value: '6' } })
    expect(shown()).toEqual({ 'Recent tickets': ['New one'] })
    fireEvent.change(input, { target: { value: 's' } })
    expect(document.querySelector('[data-details]')?.textContent).toMatch(/^SHshop1 workingNewest sessions.*Newest ticketsNew one.+Old one/)
  })

  test('a session at work is marked so though its work waits to be merged; one that ended is marked as it waits', async () => {
    const merge = (session: string, title: string): Waiting => ({ ...WAITING, module: 'github', session, words: 'Needs merge', title, mark: 'pull-request' })
    everySession = async () => [session('shop', 'r-on', 'Goes on', { state: { mark: 'working', word: 'working' } }), session('shop', 'r-over', 'Is over')]
    draw({ waiting: [merge('r-on', 'Goes on'), merge('r-over', 'Is over')] })
    await openedJump()
    const input = await screen.findByRole('combobox')
    await act(async () => {})
    const pill = () => document.querySelector('[data-details] .rounded-full')?.textContent
    expect(pill()).toBe('Working')
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(pill()).toBe('Needs merge')
  })

  test('the close beside the key that closes it closes it without going anywhere', async () => {
    draw()
    await openedJump()
    await screen.findByRole('combobox')
    expect([...document.querySelectorAll('kbd kbd')].some(key => key.textContent === 'Esc')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
    expect(go).not.toHaveBeenCalled()
  })

  test('arrows mark a row, Enter goes there and closes; the marked row is the one the pointer is on', async () => {
    draw()
    await openedJump()
    const input = await screen.findByRole('combobox')
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0]!.id)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    const second = screen.getAllByRole('option')[1]!
    expect(input.getAttribute('aria-activedescendant')).toBe(second.id)
    expect(second.getAttribute('href')).toBe('/shop/r-ask')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(go).toHaveBeenCalledWith({ projectId: 'shop', sessionId: 'r-ask' })
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })

  test('⌘/Ctrl+Enter opens the marked row in a new tab and goes nowhere here', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null)
    draw()
    await openedJump()
    const input = await screen.findByRole('combobox')
    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true })
    expect(opened).toHaveBeenCalledWith('/shop/r-cart', '_blank', 'noopener')
    expect(go).not.toHaveBeenCalled()
  })

  test('Escape closes it without going anywhere', async () => {
    draw()
    await openedJump()
    const input = await screen.findByRole('combobox')
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
    expect(go).not.toHaveBeenCalled()
  })

  test('Back or Forward closes it, the page under it having changed, and it opens empty again (#2864)', async () => {
    draw()
    await openedJump()
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'cart' } })
    act(() => void window.dispatchEvent(new PopStateEvent('popstate')))
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
    expect(go).not.toHaveBeenCalled()
    await openedJump()
    expect(await screen.findByRole('combobox')).toHaveProperty('value', '')
  })

  test('with Vimium, whose Esc only takes the keyboard out of the field, one Esc closes it all the same (#2804)', async () => {
    const { workAroundVimiumEscape } = await import('../lib/vimium-escape.js')
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: query === '(pointer: fine)' || matchMedia(query).matches })) as typeof window.matchMedia
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const undo = workAroundVimiumEscape()
    try {
      draw()
      await openedJump()
      const input = await screen.findByRole('combobox')
      input.focus()
      // Vimium's Esc: the field left, the key kept from the page.
      act(() => input.blur())
      await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
      expect(go).not.toHaveBeenCalled()
    } finally {
      undo()
      window.matchMedia = matchMedia
    }
  })

  test('it never opens over a dialog that is open, nor for a key composing a character', () => {
    draw()
    const dialog = render(<Dialog open onOpenChange={() => {}} title="A dialog">Over the page</Dialog>)
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    expect(screen.queryByRole('combobox')).toBeNull()
    dialog.unmount()
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true, isComposing: true })
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})
