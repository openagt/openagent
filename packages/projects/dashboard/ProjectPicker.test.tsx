import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { fakeHost, mountedOf, renderWithHost, ShellProjectsContext, type MountedModules } from '@openagt/ui/module/testing'
import { forgetRemembered, type ProjectSummary, type UiWhereRepo } from '@openagt/ui/module'
import { InBoxMenu } from '@openagt/sessions/parts/testing'
import { browseTree, HOME_REFUSED } from './folder-tree.testing.js'

const readRepos = vi.hoisted(() => vi.fn())
const addFolderToSearch = vi.hoisted(() => vi.fn())
const addProject = vi.hoisted(() => vi.fn())
const addFromAddress = vi.hoisted(() => vi.fn())
const newProject = vi.hoisted(() => vi.fn())
const browseFolder = vi.hoisted(() => vi.fn())
vi.mock('./calls.js', () => ({
  readRepos: () => readRepos(),
  browseFolder: (_host: unknown, path: string) => browseFolder(path),
  addFolderToSearch: (_host: unknown, folder: string) => addFolderToSearch(folder),
  addProject: (_host: unknown, path: string) => addProject(path),
  addFromAddress: (_host: unknown, address: string) => addFromAddress(address),
  newProject: (host: unknown, name: string) => newProject(host, name),
}))

const { ProjectControl, ProjectList, REPOS_SHOWN, SidebarProject, repoDetail, shownAddress } = await import('./ProjectPicker.js')
const { default: projectsUi } = await import('./index.js')

const ALPHA: ProjectSummary = { id: 'alpha-1', path: '/home/me/alpha', addedAt: '2026-01-01T00:00:00.000Z', name: 'alpha' }
const VIKE = { path: '/home/me/oss/vike', name: 'vike', url: 'https://github.com/vikejs/vike.git' }
const NOTES = { path: '/home/me/notes', name: 'notes' }

/** This computer's repos as the module's server answers them. */
const reposRead = (repos: { path: string; name: string; url?: string }[], over: { loading?: boolean } = {}) => ({ repos, loading: false, projects: [], ...over })

beforeEach(() => {
  readRepos.mockResolvedValue(reposRead([VIKE, NOTES]))
  browseFolder.mockImplementation(async (path: string) => browseTree(path))
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.clearAllMocks()
})

const NO_PROJECT = { label: 'No project' }

/** The repos a module offers (`project.repos`), mounted as the dashboard mounts a computer's module's. */
type Where = { id: string; label: string; loadingWords?: string; repos: () => Promise<{ repos: UiWhereRepo[]; loading?: boolean; unreached?: string; hint?: string }> }

/** The modules beside the picker: this one's repos on this computer, and any other module's `where`. */
function modulesWith(...others: Where[]): MountedModules {
  const own = (projectsUi.hooks['ui.option'] ?? []).filter(option => option.place === 'project.repos').map(option => ({ ...option, package: '@openagt/projects', projects: [], computer: true as const }))
  const more = others.map((where, i) => ({ place: 'project.repos' as const, order: 10 + i, ...where, package: '@openagt/github', projects: [], computer: true as const }))
  return mountedOf({ options: { 'project.repos': [...own, ...more] } })
}

type PickerProps = Parameters<typeof ProjectList>[0]

/** The list as the box's menu draws it, the menu open. */
function renderPicker(over: Partial<PickerProps> & { projects?: ProjectSummary[]; where?: Where[] } = {}) {
  const onPick = vi.fn()
  const { projects = [ALPHA], where = [], ...rest } = over
  const props: PickerProps = { none: NO_PROJECT, picked: null, onPick, ...rest }
  const modules = modulesWith(...where)
  const shell = (ui: ReactElement, listed: ProjectSummary[]) => (
    <ShellProjectsContext.Provider value={listed}>
      <InBoxMenu>{ui}</InBoxMenu>
    </ShellProjectsContext.Provider>
  )
  const view = renderWithHost(shell(<ProjectList {...props} />, projects), fakeHost('@openagt/projects'), modules)
  const rerender = (next: Partial<PickerProps> & { projects?: ProjectSummary[] }) => {
    const { projects: listed = projects, ...nextProps } = next
    view.rerender(shell(<ProjectList {...props} {...nextProps} />, listed))
  }
  return { onPick, props, rerender }
}

/** Open the menu `trigger` opens, as a person's press does. */
async function openMenu(trigger: Element): Promise<void> {
  await waitFor(() => {
    if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger)
    if (trigger.getAttribute('aria-expanded') !== 'true') throw new Error('the menu did not open')
  })
}

/** The box's menu's button, as {@link InBoxMenu} stands for it. */
const trigger = () => screen.getByRole('button', { name: 'Box menu' })
const search = () => screen.getByRole('combobox', { name: 'Search projects and repos' })
/** A row's words, a cut path once: its drawn halves, hidden beside the whole of it said to a screen reader, left out. */
const said = (row: Element) => {
  const copy = row.cloneNode(true) as Element
  for (const hidden of copy.querySelectorAll('.sr-only + [aria-hidden="true"], [data-project-mark]')) hidden.remove()
  return copy.textContent
}
const options = () => screen.getAllByRole('option').map(said)

/** A git host's repos as github offers them: by address, not on this computer. */
const GITHUB = (repos: UiWhereRepo[], more: { loading?: boolean; unreached?: string; hint?: string } = {}): Where => ({ id: 'github', label: 'On GitHub', loadingWords: 'Asking GitHub for repos…', repos: async () => ({ repos, ...more }) })

describe('ProjectList, the left column of the box\'s menu', () => {
  test('a repo\'s address is said as its host and path, over https or ssh, and never with a login in it', () => {
    expect(shownAddress('https://github.com/vikejs/vike.git')).toBe('github.com/vikejs/vike')
    expect(shownAddress('git@github.com:vikejs/vike.git')).toBe('github.com/vikejs/vike')
    expect(shownAddress('ssh://git@gitlab.com/team/app')).toBe('gitlab.com/team/app')
    expect(shownAddress('https://me:ghp_secret@github.com/me/private.git')).toBe('github.com/me/private')
  })

  test("a repo is said by its address at its host, or by its folder when its remote is a folder too", () => {
    expect(repoDetail({ path: '/home/me/oss/vike', url: 'git@github.com:vikejs/vike.git' })).toBe('github.com/vikejs/vike')
    expect(repoDetail({ path: '/home/me/blog', url: '/srv/git/blog.git' })).toBe('/home/me/blog')
    expect(repoDetail({ path: '/home/me/blog', url: 'file:///srv/git/blog.git' })).toBe('/home/me/blog')
    expect(repoDetail({ path: '/home/me/notes' })).toBe('/home/me/notes')
  })

  test("a project's row leads with its mark: its logo, else its two letters on its colour; it says its given name, and its repository's address where nothing else is said", async () => {
    const shop: ProjectSummary = { id: 'shop-3', path: '/home/me/shop', addedAt: '2026-01-01T00:00:00.000Z', name: 'shop', label: 'The shop', color: '#16a34a', remote: 'github.com/ada/shop' }
    const blog: ProjectSummary = { id: 'blog-4', path: '/home/me/blog', addedAt: '2026-01-01T00:00:00.000Z', name: 'blog', logo: 'data:image/png;base64,AAAA' }
    renderPicker({ projects: [shop, blog] })
    const shopRow = await screen.findByRole('option', { name: /The shop/ })
    expect(said(shopRow)).toBe('The shopgithub.com/ada/shop')
    const mark = shopRow.querySelector('[data-project-mark]') as HTMLElement
    expect(mark.textContent).toBe('TS')
    expect(mark.style.backgroundColor).toBe('rgb(22, 163, 74)')
    expect(screen.getByRole('option', { name: /blog/ }).querySelector('img')!.getAttribute('src')).toBe(blog.logo)
  })

  test("a project's row says what is wrong with it, that it is not set up, or what the modules note of it", async () => {
    const stranded: ProjectSummary = { ...ALPHA, errors: [{ id: 'github:unreachable', title: 'The remote is unreachable', message: 'origin could not be reached: Permission denied (publickey)', since: '2026-08-20T10:00:00.000Z' }] }
    const idle: ProjectSummary = { id: 'beta-2', path: '/home/me/beta', addedAt: '2026-01-01T00:00:00.000Z', name: 'beta', notes: [{ id: 'projects:not-activated', words: 'Not set up: add its folder again' }] }
    const local: ProjectSummary = { id: 'gamma-3', path: '/home/me/gamma', addedAt: '2026-01-01T00:00:00.000Z', name: 'gamma', notes: [{ id: 'projects:not-activated', words: 'Folder not on this disk' }] }
    const kept: ProjectSummary = { id: 'delta-4', path: '/home/me/delta', addedAt: '2026-01-01T00:00:00.000Z', name: 'delta', notes: [{ id: 'projects:not-activated', words: 'Not set up: add its folder again' }] }
    renderPicker({ projects: [stranded, idle, local, kept] })
    await openMenu(trigger())
    const broken = screen.getByRole('option', { name: /alpha/ })
    expect(within(broken).getByText('The remote is unreachable').className).toContain('text-danger')
    expect(within(broken).getByText('The remote is unreachable').getAttribute('title')).toContain('Permission denied (publickey)')
    expect(within(screen.getByRole('option', { name: /beta/ })).getByText('Not set up: add its folder again').className).toContain('text-muted-foreground')
    expect(within(screen.getByRole('option', { name: /gamma/ })).getByText('Folder not on this disk').className).toContain('text-muted-foreground')
    expect(within(screen.getByRole('option', { name: /delta/ })).getByText('Not set up: add its folder again')).toBeTruthy()
  })

  test("a repository's address typed into the search is offered to add, unless a project or repo has it; picked, it is cloned at once, and is a project", async () => {
    addFromAddress.mockResolvedValue({ ok: true, path: '/home/me/projects/shop' })
    const { onPick, rerender } = renderPicker()
    await openMenu(trigger())
    await screen.findByRole('option', { name: /vike/ })
    fireEvent.change(search(), { target: { value: 'github.com/vikejs/vike' } })
    expect(options()).toEqual(['vikegithub.com/vikejs/vike'])
    fireEvent.change(search(), { target: { value: 'ada/shop' } })
    expect(screen.queryAllByRole('option')).toEqual([])
    fireEvent.change(search(), { target: { value: 'https://github.com/ada/shop' } })
    expect(options()).toEqual(['Add github.com/ada/shopCloned to this computer, as a project'])
    fireEvent.click(screen.getByRole('option', { name: /Add github.com\/ada\/shop/ }))
    await waitFor(() => expect(addFromAddress).toHaveBeenCalledWith('https://github.com/ada/shop'))
    expect(screen.getByRole('dialog', { name: 'Add project' }).textContent).toContain('Cloning the repository…')
    rerender({ projects: [ALPHA, { id: 'shop-5', path: '/home/me/projects/shop', addedAt: '2026-01-01T00:00:00.000Z', name: 'shop' }] })
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('shop-5'))
    // Picked, nothing says so over its page (#3086).
    expect(screen.queryByRole('dialog', { name: 'Add project' })).toBeNull()
  })

  test("another module's repos follow the ones on this computer, under its own heading; one only at an address is listed once, by its folder where this computer has it; picked, it is cloned the way a typed address is", async () => {
    addFromAddress.mockResolvedValue({ ok: true, path: '/home/me/projects/bati' })
    const hosted: UiWhereRepo[] = [
      { address: 'github.com/octo-agent/shop', label: 'octo-agent/shop', private: true, why: '@octo-agent' },
      { address: 'github.com/vikejs/bati', label: 'vikejs/bati', detail: 'Scaffolder', why: 'vikejs' },
      { address: 'github.com/vikejs/vike', label: 'vikejs/vike', why: 'vikejs' },
    ]
    renderPicker({ where: [GITHUB(hosted)] })
    await openMenu(trigger())
    await screen.findByRole('option', { name: /bati/ })
    expect(options()).toEqual(['No project', 'alpha', 'vikegithub.com/vikejs/vike', 'notes/home/me/notes', 'octo-agent/shopPrivate·Not on this computer·@octo-agent', 'vikejs/batiNot on this computer·vikejs'])
    expect(screen.getByText('On GitHub')).toBeTruthy()
    // Found by its description too; its address is no "Add" row.
    fireEvent.change(search(), { target: { value: 'scaffold' } })
    expect(options()).toEqual(['vikejs/batiNot on this computer·vikejs'])
    fireEvent.change(search(), { target: { value: 'github.com/vikejs/bati' } })
    expect(options()).toEqual(['vikejs/batiNot on this computer·vikejs'])
    fireEvent.click(screen.getByRole('option', { name: /vikejs\/bati/ }))
    await waitFor(() => expect(addFromAddress).toHaveBeenCalledWith('github.com/vikejs/bati'))
  })

  test("a module's repos that could not all be read are said so, under the repos that are listed, and one whose read fails says it in its own words", async () => {
    const broken: Where = { id: 'broken', label: 'On GitLab', repos: async () => Promise.reject(new Error('down')) }
    renderPicker({ where: [GITHUB([], { unreached: 'GitHub could not be reached: its repos are not listed.' }), broken] })
    await openMenu(trigger())
    expect(await screen.findByText('GitHub could not be reached: its repos are not listed.')).toBeTruthy()
    expect(screen.getByText('On GitLab: could not load some repos.')).toBeTruthy()
    expect(screen.getByRole('option', { name: /vike/ })).toBeTruthy()
  })

  test("a module's hint, where the person can have more listed, is said under its repos", async () => {
    renderPicker({ where: [GITHUB([], { hint: 'Only your public repos are listed. To list your agent’s, private ones too, add its GitHub account in Settings › Accounts.' })] })
    await openMenu(trigger())
    expect(await screen.findByText('Only your public repos are listed. To list your agent’s, private ones too, add its GitHub account in Settings › Accounts.')).toBeTruthy()
  })

  test("while a module's repos are being read, the menu says so in its words and asks again", async () => {
    const asked = vi.fn(async () => ({ repos: [] as UiWhereRepo[], loading: true }))
    renderPicker({ where: [{ ...GITHUB([]), repos: asked }] })
    await openMenu(trigger())
    expect(await screen.findByText('Asking GitHub for repos…')).toBeTruthy()
    const before = asked.mock.calls.length
    asked.mockResolvedValue({ repos: [{ address: 'github.com/octo/app', label: 'octo/app', why: '@octo' }], loading: false })
    await waitFor(() => expect(asked.mock.calls.length).toBeGreaterThan(before), { timeout: 4000 })
    expect(await screen.findByRole('option', { name: /octo\/app/ })).toBeTruthy()
    expect(screen.queryByText('Asking for the repos on GitHub…')).toBeNull()
  })

  test('while the look through this computer is still on its way, the menu says so and asks again', async () => {
    readRepos.mockResolvedValue(reposRead([], { loading: true }))
    renderPicker()
    await openMenu(trigger())
    expect(await screen.findByText('Looking for repos on this computer…')).toBeTruthy()
    const before = readRepos.mock.calls.length
    readRepos.mockResolvedValue(reposRead([VIKE]))
    await waitFor(() => expect(readRepos.mock.calls.length).toBeGreaterThan(before), { timeout: 4000 })
    expect(await screen.findByRole('option', { name: /vike/ })).toBeTruthy()
    expect(screen.queryByText('Looking for repos on this computer…')).toBeNull()
  })

  test('the repos are read as the page opens, before the menu is: the crawl behind them has run by then', async () => {
    renderPicker()
    await waitFor(() => expect(readRepos).toHaveBeenCalled())
  })

  test('the menu lists no project, the projects, then the repos that are not projects, each with its address or its folder', async () => {
    renderPicker()
    await openMenu(trigger())
    await screen.findByRole('option', { name: /vike/ })
    expect(options()).toEqual(['No project', 'alpha', 'vikegithub.com/vikejs/vike', 'notes/home/me/notes'])
    expect(screen.getByText('Projects')).toBeTruthy()
    expect(screen.getByText('Repos')).toBeTruthy()
  })

  test('the search finds a repo by its name, its folder or its address, and a project by its name', async () => {
    renderPicker()
    await openMenu(trigger())
    await screen.findByRole('option', { name: /vike/ })
    fireEvent.change(search(), { target: { value: 'VIKEJS' } })
    expect(options()).toEqual(['vikegithub.com/vikejs/vike'])
    fireEvent.change(search(), { target: { value: 'me/notes' } })
    expect(options()).toEqual(['notes/home/me/notes'])
    fireEvent.change(search(), { target: { value: 'alp' } })
    expect(options()).toEqual(['alpha'])
    fireEvent.change(search(), { target: { value: 'no-such-repo' } })
    expect(screen.queryAllByRole('option')).toEqual([])
    expect(screen.getByText('No project or repo by that name.')).toBeTruthy()
  })

  test('the first match of a search is highlighted, so Enter picks it', async () => {
    const { onPick } = renderPicker()
    await openMenu(trigger())
    await screen.findByRole('option', { name: /vike/ })
    // Typed, as a person types: the combobox highlights on an input that carries its input type.
    fireEvent.input(search(), { target: { value: 'alp' }, inputType: 'insertText' })
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(onPick).toHaveBeenLastCalledWith('alpha-1')
  })

  test('a search lists what is called so first: every folder has the name of the home it is in', async () => {
    readRepos.mockResolvedValue(reposRead(['notes', 'some-home', 'home-page'].map(name => ({ path: `/home/me/${name}`, name }))))
    renderPicker({ projects: [] })
    await openMenu(trigger())
    await screen.findByRole('option', { name: /notes/ })
    fireEvent.change(search(), { target: { value: 'home' } })
    expect(options()).toEqual(['home-page/home/me/home-page', 'some-home/home/me/some-home', 'notes/home/me/notes'])
  })

  test('with nothing typed only the first repos are listed, and the search reaches the rest', async () => {
    const many = Array.from({ length: REPOS_SHOWN + 5 }, (_, i) => ({ path: `/home/me/r${i}`, name: `r${i}` }))
    readRepos.mockResolvedValue(reposRead(many))
    renderPicker({ projects: [] })
    await openMenu(trigger())
    await screen.findByRole('option', { name: /^r0/ })
    expect(options()).toHaveLength(1 + REPOS_SHOWN)
    expect(screen.getByText(`Search to see more of the ${REPOS_SHOWN + 5} repos.`)).toBeTruthy()
    fireEvent.change(search(), { target: { value: `r${REPOS_SHOWN + 4}` } })
    expect(options()).toEqual([`r${REPOS_SHOWN + 4}/home/me/r${REPOS_SHOWN + 4}`])
  })

  test('a project opens its page, and no project the page of a session with none', async () => {
    const { onPick } = renderPicker({ picked: 'alpha-1' })
    await openMenu(trigger())
    // The pick is the tick at the row's end; the other rows carry none.
    expect(screen.getByRole('option', { name: 'alpha' }).lastElementChild!.querySelector('.lucide-check') !== null).toBe(true)
    expect(screen.getByRole('option', { name: 'No project' }).lastElementChild!.querySelector('.lucide-check') !== null).toBe(false)
    fireEvent.click(await screen.findByRole('option', { name: 'No project' }))
    expect(onPick).toHaveBeenLastCalledWith(null)
    cleanup()
    const second = renderPicker()
    await openMenu(trigger())
    fireEvent.click(await screen.findByRole('option', { name: 'alpha' }))
    expect(second.onPick).toHaveBeenLastCalledWith('alpha-1')
  })

  test('a repo picked is made a project at once, with no question first (#2848), and once the projects have it, its page opens', async () => {
    addProject.mockResolvedValue({ ok: true, path: VIKE.path })
    const { onPick, rerender } = renderPicker()
    await openMenu(trigger())
    fireEvent.click(await screen.findByRole('option', { name: /vike/ }))
    await waitFor(() => expect(addProject).toHaveBeenCalledWith(VIKE.path))
    expect(onPick).not.toHaveBeenCalled()
    rerender({ projects: [ALPHA, { id: 'vike-9', path: VIKE.path, addedAt: '2026-01-01T00:00:00.000Z', name: 'vike' }] })
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('vike-9'))
  })

  test('a project added is picked once the projects read again have it, after its panel has gone too, unless another was picked meanwhile', async () => {
    addProject.mockResolvedValue({ ok: true, path: VIKE.path })
    const VIKE_PROJECT = { id: 'vike-9', path: VIKE.path, addedAt: '2026-01-01T00:00:00.000Z', name: 'vike' }
    const { onPick, rerender } = renderPicker()
    await openMenu(trigger())
    fireEvent.click(await screen.findByRole('option', { name: /vike/ }))
    fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Add project' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Add project' })).toBeNull()
    rerender({ projects: [ALPHA, VIKE_PROJECT] })
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('vike-9'))
    cleanup()
    // alpha opened before the projects are read again: alpha stays.
    const second = renderPicker()
    await openMenu(trigger())
    fireEvent.click(await screen.findByRole('option', { name: /vike/ }))
    fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Add project' }), { key: 'Escape' })
    await waitFor(() => expect(addProject).toHaveBeenCalledTimes(2))
    second.rerender({ picked: 'alpha-1' })
    second.rerender({ picked: 'alpha-1', projects: [ALPHA, VIKE_PROJECT] })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(second.onPick).not.toHaveBeenCalled()
  })

  test('a repo that could not be added stays a repo, and Cancel opens nothing', async () => {
    addProject.mockResolvedValue({ ok: false, error: 'git is not installed' })
    const { onPick } = renderPicker()
    await openMenu(trigger())
    fireEvent.click(await screen.findByRole('option', { name: /notes/ }))
    await screen.findByText('git is not installed')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Add project' })).toBeNull()
    expect(onPick).not.toHaveBeenCalled()
  })

  test('the panel closed by Escape gives focus back where the box\'s menu does; a repo picked shuts the menu first', async () => {
    addProject.mockResolvedValue({ ok: true, path: NOTES.path })
    renderPicker()
    await openMenu(trigger())
    fireEvent.click(await screen.findByRole('option', { name: /notes/ }))
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Add project' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Add project' })).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })

  test('"Search another folder…" shuts the menu and opens the folder browser; the folder taken is looked in, and the repos are read again', async () => {
    addFolderToSearch.mockResolvedValue({ ok: true })
    renderPicker()
    await openMenu(trigger())
    await screen.findByRole('option', { name: /vike/ })
    readRepos.mockResolvedValue(reposRead([VIKE, NOTES, { path: '/work/client', name: 'client' }]))
    fireEvent.click(screen.getByText('Search another folder…'))
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    const dialog = within(await screen.findByRole('dialog', { name: 'Search another folder' }))
    fireEvent.click(await dialog.findByRole('option', { name: 'oss' }))
    const press = dialog.getByRole('button', { name: 'Search this folder' }) as HTMLButtonElement
    await waitFor(() => expect(press.disabled).toBe(false))
    fireEvent.click(press)
    await waitFor(() => expect(addFolderToSearch).toHaveBeenCalledWith('/home/me/oss'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search another folder' })).toBeNull())
    await openMenu(trigger())
    await screen.findByRole('option', { name: /client/ })
  })

  test('"Add a project…" shuts the menu and opens the rail\'s dialog; a folder picked there is made a project', async () => {
    addProject.mockResolvedValue({ ok: true, path: NOTES.path })
    renderPicker()
    fireEvent.click(screen.getByRole('button', { name: 'Add a project…' }))
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    const dialog = within(await screen.findByRole('dialog', { name: 'Add a project' }))
    fireEvent.click(dialog.getByRole('option', { name: /^Folder on this computer/ }))
    fireEvent.click(await dialog.findByRole('option', { name: /notes/ }))
    await waitFor(() => expect(addProject).toHaveBeenCalledWith(NOTES.path))
  })

  test('a project picked shuts the menu', async () => {
    const { onPick } = renderPicker()
    fireEvent.click(await screen.findByRole('option', { name: 'alpha' }))
    expect(onPick).toHaveBeenLastCalledWith('alpha-1')
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
  })

  test("the launcher's part of the box's menu is the list, a pick moving the launcher, the agent's pick first; a session's box and a profile's have none", async () => {
    const pickProject = vi.fn()
    const control = (props: Record<string, unknown>) =>
      renderWithHost(
        <ShellProjectsContext.Provider value={[ALPHA]}>
          <InBoxMenu>
            <ProjectControl {...({ in: 'launcher', projectId: 'alpha-1', busy: false, pickProject, ...props } as unknown as Parameters<typeof ProjectControl>[0])} />
          </InBoxMenu>
        </ShellProjectsContext.Provider>,
        fakeHost('@openagt/projects'),
        modulesWith(),
      )
    control({})
    const row = screen.getAllByRole('option')[0]!
    expect(row.textContent).toBe('Any projectsBased on your prompt, the agent picks one project, several, or none. If unsure which, it asks you.')
    expect(row.querySelector('.lucide-sparkles')).not.toBeNull()
    fireEvent.click(row)
    expect(pickProject).toHaveBeenLastCalledWith(undefined)
    cleanup()
    control({ in: 'session' })
    expect(screen.queryByRole('combobox')).toBeNull()
    cleanup()
    control({ in: 'profile', projectId: undefined })
    expect(screen.queryByRole('combobox')).toBeNull()
    cleanup()
    control({ pickProject: undefined })
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})

describe('SidebarProject', () => {
  function renderAdd(projects: ProjectSummary[] = [ALPHA]) {
    const onAdded = vi.fn()
    const ui = (listed: ProjectSummary[]) => (
      <ShellProjectsContext.Provider value={listed}>
        <SidebarProject onAdded={onAdded} />
      </ShellProjectsContext.Provider>
    )
    const view = renderWithHost(ui(projects), fakeHost('@openagt/projects'), modulesWith(GITHUB([{ label: 'suleimansh/agent', address: 'github.com/suleimansh/agent', private: true }])))
    fireEvent.click(screen.getByRole('button', { name: 'Add a project' }))
    return { onAdded, rerender: (listed: ProjectSummary[]) => view.rerender(ui(listed)) }
  }
  const dialog = () => within(screen.getByRole('dialog', { name: 'Add a project' }))
  /** What "Add your first project" opens. */
  const First = (projectsUi.hooks['ui.action']!.find(action => action.place === 'attention.fix') as unknown as { Dialog: (props: { onDone: () => void }) => ReactElement }).Dialog

  test("the rail's + opens a dialog: where a project starts from, and a search over the repos that could be one", async () => {
    renderAdd()
    expect(dialog().getAllByRole('option').map(said)).toEqual(['GitHub repositoryPick one of your GitHub repos', 'Git URLClone from any address', 'Folder on this computerCode that\u2019s already here', 'New projectStart with an empty repo'])
    fireEvent.change(dialog().getByRole('combobox', { name: 'Search repos' }), { target: { value: 'v' } })
    await dialog().findByRole('option', { name: /vike/ })
    expect(dialog().queryByRole('option', { name: /alpha/ })).toBeNull()
  })

  test('a search for a project added already finds it, says so, and opens it', async () => {
    const { onAdded } = renderAdd()
    fireEvent.change(dialog().getByRole('combobox', { name: 'Search repos' }), { target: { value: 'alp' } })
    const row = await dialog().findByRole('option', { name: /alpha/ })
    expect(said(row)).toContain('Already added')
    expect(dialog().queryByText(/No repo by that name/)).toBeNull()
    fireEvent.click(row)
    expect(onAdded).toHaveBeenCalledWith(ALPHA.id)
  })

  test('GitHub repository lists the repos the accounts reach; Folder on this computer is the folder browser, at the home folder; Escape steps back, then closes', async () => {
    renderAdd()
    fireEvent.click(dialog().getByRole('option', { name: /^GitHub repository/ }))
    await dialog().findByRole('option', { name: /suleimansh\/agent/ })
    expect(dialog().queryByRole('option', { name: /vike/ })).toBeNull()
    fireEvent.keyDown(dialog().getByRole('combobox', { name: 'Search repos' }), { key: 'Escape' })
    fireEvent.click(dialog().getByRole('option', { name: /^Folder on this computer/ }))
    expect((dialog().getByRole('combobox', { name: 'Folder' }) as HTMLInputElement).value).toBe('~/')
    await dialog().findByRole('option', { name: 'oss' })
    expect(dialog().getAllByRole('option').map(said)).toEqual(['..', 'notesGit repo', 'oss'])
    // No system folder dialog: it was slow, and unlike the page (#2818).
    expect(dialog().queryByRole('button', { name: 'Choose a folder…' })).toBeNull()
    expect(dialog().queryByText('Search another folder…')).toBeNull()
    fireEvent.keyDown(dialog().getByRole('combobox', { name: 'Folder' }), { key: 'Escape' })
    fireEvent.keyDown(dialog().getByRole('combobox', { name: 'Search repos' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Add a project' })).toBeNull()
  })

  test('the home folder is no project: Add is off there and says why; a folder in it that could not be added gives the browser back, at that folder', async () => {
    addProject.mockResolvedValue({ ok: false, error: 'git is not installed' })
    renderAdd()
    fireEvent.click(dialog().getByRole('option', { name: /^Folder on this computer/ }))
    await dialog().findByText(HOME_REFUSED)
    expect((dialog().getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(dialog().getByRole('option', { name: 'oss' }))
    await waitFor(() => expect((dialog().getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(dialog().getByRole('button', { name: 'Add' }))
    await screen.findByText('git is not installed')
    expect(addProject).toHaveBeenCalledWith('/home/me/oss')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect((await dialog().findByRole('combobox', { name: 'Folder' }) as HTMLInputElement).value).toBe('~/oss/')
  })

  test('a repo picked there is added at once, and once it is a project, it is the one shown, with no dialog left (#3086)', async () => {
    addProject.mockResolvedValue({ ok: true, path: VIKE.path })
    const { onAdded, rerender } = renderAdd()
    fireEvent.click(dialog().getByRole('option', { name: /^Folder on this computer/ }))
    fireEvent.click(await dialog().findByRole('option', { name: 'oss' }))
    fireEvent.click(await dialog().findByRole('option', { name: /vike/ }))
    await waitFor(() => expect(addProject).toHaveBeenCalledWith(VIKE.path))
    rerender([ALPHA, { id: 'vike-9', path: VIKE.path, addedAt: '2026-01-01T00:00:00.000Z', name: 'vike' }])
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('vike-9'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  test("a first project's own page opens once it is added (#3086)", async () => {
    addProject.mockResolvedValue({ ok: true, path: VIKE.path })
    const onDone = vi.fn()
    const openProject = vi.fn()
    const ui = (listed: ProjectSummary[]) => (
      <ShellProjectsContext.Provider value={listed}>
        <First onDone={onDone} />
      </ShellProjectsContext.Provider>
    )
    const view = renderWithHost(ui([]), { ...fakeHost('@openagt/projects'), openProject }, modulesWith())
    fireEvent.click(dialog().getByRole('option', { name: /^Folder on this computer/ }))
    fireEvent.click(await dialog().findByRole('option', { name: 'oss' }))
    fireEvent.click(await dialog().findByRole('option', { name: /vike/ }))
    await waitFor(() => expect(addProject).toHaveBeenCalledWith(VIKE.path))
    expect(openProject).not.toHaveBeenCalled()
    view.rerender(ui([{ id: 'vike-9', path: VIKE.path, addedAt: '2026-01-01T00:00:00.000Z', name: 'vike' }]))
    await waitFor(() => expect(openProject).toHaveBeenCalledWith('vike-9'))
    expect(onDone).toHaveBeenCalled()
  })

  test('for a first project, the dialog says what adding one does where it starts, before anything is picked; the rail\'s does not', async () => {
    renderAdd()
    expect(dialog().queryByText(/leaves your files and your branch as they are/)).toBeNull()
    cleanup()
    renderWithHost(<First onDone={() => {}} />, fakeHost('@openagt/projects'), modulesWith())
    expect(dialog().getByText(/leaves your files and your branch as they are/)).toBeTruthy()
    fireEvent.click(dialog().getByRole('option', { name: /^Folder on this computer/ }))
    expect(dialog().queryByText(/leaves your files and your branch as they are/)).toBeNull()
  })

  test('New project makes one from a name, and shows it', async () => {
    newProject.mockResolvedValue({ ok: true, path: '/home/me/projects/my-app' })
    const { onAdded, rerender } = renderAdd()
    fireEvent.click(dialog().getByRole('option', { name: /^New project/ }))
    fireEvent.change(dialog().getByLabelText(/^Project name/), { target: { value: 'my-app' } })
    fireEvent.click(dialog().getByRole('button', { name: 'Make the project' }))
    await waitFor(() => expect(newProject).toHaveBeenCalledWith(expect.anything(), 'my-app'))
    rerender([ALPHA, { id: 'my-app-3', path: '/home/me/projects/my-app', addedAt: '2026-01-01T00:00:00.000Z', name: 'my-app' }])
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('my-app-3'))
  })

  test('a new project that could not be made says why', async () => {
    newProject.mockRejectedValue(new Error("EACCES: permission denied, mkdir '/home/me/projects/my-app'"))
    renderAdd()
    fireEvent.click(dialog().getByRole('option', { name: /^New project/ }))
    fireEvent.change(dialog().getByLabelText(/Project name/), { target: { value: 'my-app' } })
    fireEvent.click(dialog().getByRole('button', { name: 'Make the project' }))
    expect(await dialog().findByText("EACCES: permission denied, mkdir '/home/me/projects/my-app'")).toBeTruthy()
  })

  test('with no account at GitHub, its list says how to have one, not that no repo has that name; a search GitHub does not answer says so', async () => {
    renderWithHost(<First onDone={() => {}} />, fakeHost('@openagt/projects'), modulesWith())
    fireEvent.click(dialog().getByRole('option', { name: /^GitHub repository/ }))
    expect(await dialog().findByText('No repos to list. Add a GitHub account in Settings › Accounts, or paste a repo’s address.')).toBeTruthy()
    cleanup()
    renderWithHost(<First onDone={() => {}} />, fakeHost('@openagt/projects'), modulesWith(GITHUB([], { unreached: 'GitHub did not answer.' })))
    fireEvent.change(dialog().getByRole('combobox', { name: 'Search repos' }), { target: { value: 'zzz' } })
    expect(await dialog().findByText('GitHub did not answer.')).toBeTruthy()
  })

  test('a search while this computer is still looked through says that it is looking, not that no repo has that name', async () => {
    readRepos.mockResolvedValue(reposRead([], { loading: true }))
    renderAdd()
    fireEvent.change(dialog().getByRole('combobox', { name: 'Search repos' }), { target: { value: 'blog' } })
    expect(await dialog().findByText('Looking for repos on this computer…')).toBeTruthy()
    expect(dialog().queryByText(/No repo by that name/)).toBeNull()
  })
})

test("what one press brings up (a folder behind main) is said quietly, with the plain dot; what is wrong stays red", async () => {
  const behind: ProjectSummary = { id: 'b', path: '/home/me/behind', addedAt: '2026-01-01T00:00:00.000Z', name: 'behind', errors: [{ id: 'git-branches:folder-behind', title: 'This project’s folder is 25 commits behind main.', fixed: true }] }
  const broken: ProjectSummary = { id: 'x', path: '/home/me/broken', addedAt: '2026-01-01T00:00:00.000Z', name: 'broken', errors: [{ id: 'store:sync', title: 'The remote is unreachable' }] }
  renderPicker({ projects: [behind, broken] })
  const quiet = await screen.findByText('This project’s folder is 25 commits behind main.')
  expect(quiet.className).toContain('text-muted-foreground')
  expect(screen.getByText('The remote is unreachable').className).toContain('text-danger')
})
