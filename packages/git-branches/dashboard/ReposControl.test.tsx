import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import type { SessionOptions } from '@openagt/sessions'
import { forgetRemembered, useModuleHost } from '@openagt/ui/module'
import { fakeHost, hoverTooltip, mountedOf, openMenu, renderWithHost } from '@openagt/ui/module/testing'
import { loadingLines } from '@openagt/sessions/parts/testing'
import { folderName } from '../src/repo-names.js'
import { repoGroups, ReposControl, ReposMenu, reposLabel, reposSaid, withRepos } from './ReposControl.js'

// The repos a session works with, under the message box (`composer.control` at `context`): the
// launcher's menu that picks them into the session's options, and a session's, which adds to the ones it has.

const onRepos = vi.fn()

/**
 * The repos on this computer as `projects` offers them (`project.repos`), each by its
 * folder, read from `onRepos` as the test answers it: what the Context menu lists beside the projects.
 */
const THIS_COMPUTER = mountedOf({
  options: {
    'project.repos': [
      {
        place: 'project.repos',
        id: 'this-computer',
        label: 'Repos',
        order: 0,
        repos: async () => {
          const read = (await onRepos()) as { repos: { path: string; name: string; url?: string }[]; reposLoading: boolean }
          return { repos: read.repos.map(repo => ({ folder: repo.path, label: repo.name, detail: repo.url ? repo.url.replace(/^https:\/\//, '').replace(/\.git$/, '') : repo.path })), loading: read.reposLoading }
        },
        package: '@openagt/projects',
        projects: [],
        computer: true,
      },
    ],
  },
})
const render = (ui: ReactElement) => renderWithHost(ui, fakeHost('@openagt/git-branches'), THIS_COMPUTER)

afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.clearAllMocks()
})

const row = (path: string, label = folderName(path), search = path) => ({ value: path, label, detail: path, path, search })
const READ = { hosted: [], reposLoading: false, hostedLoading: false }
const context = () => screen.getByRole('combobox', { name: /^Repos/ })

describe("the session's repos", () => {
  test("a copy is named by the repo folder's own name, as the session names it", () => {
    expect(folderName('/home/me/oss/vike')).toBe('vike')
    expect(folderName('/home/me/oss/vike/')).toBe('vike')
    expect(folderName('C:\\code\\site')).toBe('site')
  })

  test('the picked ones on top, then the projects and the repos none of them picked, and a search by name, folder or address', () => {
    const projects = [row('/home/me/alpha')]
    const repos = [row('/home/me/oss/vike', 'vike', '/home/me/oss/vike\nhttps://github.com/vikejs/vike'), row('/home/me/notes')]
    const labels = (groups: ReturnType<typeof repoGroups>) => groups.map(group => [group.value, group.items.map(item => item.label)])
    expect(labels(repoGroups(projects, repos, [], ''))).toEqual([
      ['projects', ['alpha']],
      ['repos', ['vike', 'notes']],
    ])
    // A picked one is on top, and not again in its group.
    expect(labels(repoGroups(projects, repos, [{ from: '/home/me/notes', name: 'notes' }], ''))).toEqual([
      ['picked', ['notes']],
      ['projects', ['alpha']],
      ['repos', ['vike']],
    ])
    expect(repoGroups(projects, repos, [], 'VIKEJS').flatMap(group => group.items.map(item => item.label))).toEqual(['vike'])
    expect(repoGroups(projects, repos, [], 'nothing-like-it')).toEqual([])
    // A search keeps the picked ones in sight.
    expect(labels(repoGroups(projects, repos, [{ from: '/home/me/notes', name: 'notes' }], 'vike'))).toEqual([
      ['picked', ['notes']],
      ['repos', ['vike']],
    ])
  })

  test('a search lists what is called so first: every folder has the name of the home it is in', () => {
    const repos = ['/home/me/notes', '/home/me/some-home', '/home/me/home-page'].map(path => row(path))
    expect(repoGroups([], repos, [], 'home')[0]!.items.map(item => item.label)).toEqual(['home-page', 'some-home', 'notes'])
  })

  test('a picked repo past the first ones listed is on top, so it can be taken off without a search', () => {
    const repos = Array.from({ length: 80 }, (_, n) => row(`/home/me/r${n}`))
    const shown = repoGroups([], repos, [], '')[0]!.items.length
    expect(shown).toBeLessThan(80)
    const withLast = repoGroups([], repos, [{ from: '/home/me/r79', name: 'r79' }], '')
    expect(withLast[0]!.items.map(item => item.label)).toEqual(['r79'])
  })

  test('the button says the first repo and how many more, as the web\'s: the project\'s own first; its name says how many, and its hover their names', async () => {
    onRepos.mockResolvedValue({ repos: [], ...READ })
    render(<ReposMenu picked={[]} projects={[]} busy={false} onChange={() => {}} />)
    expect(context().textContent).toBe('Repos')
    expect(context().getAttribute('aria-label')).toBe('Repos')
    expect((await hoverTooltip(context())).textContent).toBe("Repos to copy into the session's folder")
    cleanup()
    const two = [{ from: '/home/me/oss/vike', name: 'vike' }, { from: '/home/me/notes', name: 'notes' }]
    render(<ReposMenu picked={two} projects={[]} busy={false} onChange={() => {}} />)
    expect(context().textContent).toBe('vike+1')
    expect(context().getAttribute('aria-label')).toBe('Repos: 2 repos')
    cleanup()
    render(<ReposMenu picked={two.slice(0, 1)} projects={[]} busy={false} onChange={() => {}} project="shop" without="/w/shop" />)
    expect(context().textContent).toBe('shop+1')
    expect(reposSaid(['vike', 'notes'])).toBe("Copied into the session's folder: vike, notes")
    expect(reposLabel('shop', [])).toEqual({ first: 'shop', more: 0 })
  })

  test("the picked ones are on top with a × and their tick, every other row has its +; a press adds one or takes it off without closing the menu", async () => {
    onRepos.mockResolvedValue({ repos: [{ path: '/home/me/oss/vike', name: 'vike' }, { path: '/home/me/notes', name: 'notes' }], ...READ })
    const onChange = vi.fn()
    render(<ReposMenu picked={[{ from: '/home/me/notes', name: 'notes' }]} projects={[]} busy={false} onChange={onChange} />)
    await openMenu(context())
    expect(screen.getByText("+ copies a repo into the session's folder.")).toBeTruthy()
    const options = await screen.findAllByRole('option')
    expect(options.map(option => option.textContent?.replace(/\/.*/, ''))).toEqual(['notes', 'vike'])
    const notes = options[0]!
    expect(notes.getAttribute('aria-selected')).toBe('true')
    expect(notes.querySelector('[aria-label="Remove"]')).not.toBeNull()
    const vike = screen.getByRole('option', { name: /vike/ })
    expect(vike.getAttribute('aria-selected')).toBe('false')
    expect(vike.querySelector('[aria-label="Add"]')).not.toBeNull()
    fireEvent.click(vike)
    expect(onChange).toHaveBeenLastCalledWith([{ from: '/home/me/notes', name: 'notes' }, { from: '/home/me/oss/vike', name: 'vike' }])
    fireEvent.click(notes)
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(context().getAttribute('aria-expanded')).toBe('true')
  })

  test("with a project, its own repo leads the list, kept with the project, and each picked one is a copy", async () => {
    onRepos.mockResolvedValue({ repos: [{ path: '/home/me/notes', name: 'notes' }], ...READ })
    render(<ReposMenu picked={[{ from: '/home/me/notes', name: 'notes' }]} projects={[]} busy={false} onChange={() => {}} project="shop" without="/w/shop" />)
    await openMenu(context())
    const lead = screen.getByRole('listbox').closest('[role="dialog"]')!.querySelector('div[role="presentation"]')!
    expect(lead.textContent).toContain('shop')
    expect(lead.textContent).toContain('project')
    expect(lead.querySelector('[aria-label="Always included: the project\'s repo"]')).not.toBeNull()
    expect((await screen.findByRole('option', { name: /notes/ })).textContent).toContain('copy')
    expect(screen.getByText("+ copies another repo into the session's folder.")).toBeTruthy()
  })

  test('the first match of a search is highlighted, so Enter ticks it', async () => {
    onRepos.mockResolvedValue({ repos: [{ path: '/home/me/oss/vike', name: 'vike' }, { path: '/home/me/notes', name: 'notes' }], ...READ })
    const onChange = vi.fn()
    render(<ReposMenu picked={[]} projects={[]} busy={false} onChange={onChange} />)
    await openMenu(context())
    await screen.findByRole('option', { name: /notes/ })
    const search = screen.getByRole('combobox', { name: 'Search repos' })
    // Typed, as a person types: the combobox highlights on an input that carries its input type.
    fireEvent.input(search, { target: { value: 'notes' }, inputType: 'insertText' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith([{ from: '/home/me/notes', name: 'notes' }])
  })

  test('while the look through this computer is still on its way, the menu says so and asks again', async () => {
    onRepos.mockResolvedValue({ repos: [], ...READ, reposLoading: true })
    render(<ReposMenu picked={[]} projects={[]} busy={false} onChange={() => {}} />)
    await openMenu(context())
    expect(await screen.findByText('Looking for repos…')).toBeTruthy()
    expect(screen.queryByText('No repo by that name.')).toBeNull()
    const before = onRepos.mock.calls.length
    onRepos.mockResolvedValue({ repos: [{ path: '/home/me/oss/vike', name: 'vike' }], ...READ })
    await waitFor(() => expect(onRepos.mock.calls.length).toBeGreaterThan(before), { timeout: 4000 })
    expect(await screen.findByRole('option', { name: /vike/ })).toBeTruthy()
    expect(screen.queryByText('Looking for repos…')).toBeNull()
  })

  test("in a session the repos it has stay ticked: a press on one keeps it, and a repo ticked beside them is named beside them", async () => {
    onRepos.mockResolvedValue({ repos: [{ path: '/home/me/oss/vike', name: 'vike' }, { path: '/oss/vike', name: 'vike' }], ...READ })
    const onChange = vi.fn()
    const kept = [{ name: 'vike', from: '/home/me/oss/vike' }]
    render(<ReposMenu picked={kept} kept={kept} projects={[]} busy={false} onChange={onChange} />)
    await openMenu(context())
    expect(screen.getByText("+ copies another repo into the session's folder, with your next message.")).toBeTruthy()
    const rows = await screen.findAllByRole('option', { name: /vike/ })
    fireEvent.click(rows.find(row => row.getAttribute('aria-selected') === 'true')!)
    expect(onChange).toHaveBeenLastCalledWith(kept)
    fireEvent.click(rows.find(row => row.getAttribute('aria-selected') === 'false')!)
    expect(onChange).toHaveBeenLastCalledWith([...kept, { from: '/oss/vike', name: 'vike-2' }])
  })

  test('two folders of one name are told apart by a number, as their copies are named in the session folder', async () => {
    onRepos.mockResolvedValue({ repos: [{ path: '/work/app', name: 'app' }, { path: '/oss/app', name: 'app' }], ...READ })
    const onChange = vi.fn()
    render(<ReposMenu picked={[{ from: '/work/app', name: 'app' }]} projects={[]} busy={false} onChange={onChange} />)
    await openMenu(context())
    const rows = await screen.findAllByRole('option', { name: /app/ })
    fireEvent.click(rows.find(row => row.getAttribute('aria-selected') === 'false')!)
    expect(onChange).toHaveBeenLastCalledWith([{ from: '/work/app', name: 'app' }, { from: '/oss/app', name: 'app-2' }])
  })
})

describe('the control', () => {
  const props = (box: 'launcher' | 'session' | 'profile', options: SessionOptions, onChange = vi.fn(), defaults: SessionOptions = {}) => ({ in: box, projectId: 'p', options, defaults, onChange, busy: false, say: () => {} })

  test("the launcher's pick is written to git-branches' slice, its other picks kept, and the slice goes when it holds nothing", async () => {
    onRepos.mockResolvedValue({ repos: [{ path: '/home/me/notes', name: 'notes' }], ...READ })
    const onChange = vi.fn()
    render(<ReposControl {...props('launcher', { 'git-branches': { base: 'dev' }, publish: 'commit' }, onChange)} />)
    await openMenu(context())
    fireEvent.click(await screen.findByRole('option', { name: /notes/ }))
    expect(onChange).toHaveBeenLastCalledWith({ publish: 'commit', 'git-branches': { base: 'dev', repos: [{ name: 'notes', from: '/home/me/notes' }] } })
    expect(withRepos({ 'git-branches': { repos: [{ name: 'notes', from: '/home/me/notes' }] }, publish: 'commit' }, [])).toEqual({ publish: 'commit' })
  })

  test("a session starts with its profile's repos until others are picked for it: none at all is a pick over them, and they are loading until they are known (#3072, #3147)", async () => {
    onRepos.mockResolvedValue({ repos: [], ...READ })
    const defaults = { 'git-branches': { repos: [{ name: 'vike', from: '/home/me/oss/vike' }] } }
    const onChange = vi.fn()
    render(<ReposControl {...props('launcher', {}, onChange, defaults)} />)
    expect(context().getAttribute('aria-label')).toBe('Repos: 1 repo')
    await openMenu(context())
    fireEvent.click(await screen.findByRole('option', { name: /vike/ }))
    expect(onChange).toHaveBeenLastCalledWith({ 'git-branches': { repos: [] } })
    cleanup()
    render(<ReposControl {...props('launcher', { 'git-branches': { repos: [] } }, onChange, defaults)} />)
    expect(context().textContent).toBe('Repos')
    cleanup()
    render(<ReposControl in="launcher" projectId="p" options={{}} onChange={onChange} busy={false} say={() => {}} />)
    expect(loadingLines()).toEqual(['Repos'])
  })

  test("a profile's editor picks them the same way; a session counts the ones its next message goes with", async () => {
    onRepos.mockResolvedValue({ repos: [], ...READ })
    render(<ReposControl {...props('profile', {})} />)
    expect(context().textContent).toBe('Repos')
    cleanup()
    const recorded = { 'git-branches': { repos: [{ name: 'vike', from: '/home/me/oss/vike' }] } }
    render(<ReposControl {...props('session', recorded)} recorded={recorded} />)
    expect(screen.getByRole('combobox', { name: 'Repos: 1 repo' })).toBeTruthy()
  })
})

describe('repos only on GitHub', () => {
  /** This computer's repos, GitHub's (one of them here already, one a project's), and the panel that makes a repo a project, which says what it was given and adds it on a press. */
  const added = vi.fn()
  function withGitHub(): ReturnType<typeof mountedOf> {
    const github = {
      place: 'project.repos' as const,
      id: 'github',
      label: 'On GitHub',
      order: 10,
      repos: async () => ({
        repos: [
          { address: 'github.com/me/recipe-box', label: 'me/recipe-box', private: true as const, why: '@me' },
          { address: 'github.com/me/vike', label: 'me/vike' },
          { address: 'github.com/me/shop', label: 'me/shop' },
        ],
      }),
      package: '@openagt/github',
      projects: [],
      computer: true as const,
    }
    const here = {
      ...THIS_COMPUTER.options['project.repos'][0]!,
      repos: async () => ({ repos: [{ folder: '/home/me/oss/vike', label: 'vike', detail: 'github.com/me/vike', address: 'github.com/me/vike' }] }),
    }
    // It says whose host it is drawn with: its own module's, which its server answers.
    const Panel = ({ address = '', onAdded, onClose }: { address?: string; onAdded: (path: string) => void; onClose: () => void }) => (
      <div role="dialog" aria-label={`Add ${address}`} data-host={useModuleHost().package}>
        <button type="button" onClick={() => (added(address), onAdded(`/home/me/${address.split('/').pop()}`), onClose())}>
          Add it
        </button>
      </div>
    )
    return mountedOf({ options: { 'project.repos': [here, github], 'project.add': [{ place: 'project.add', id: 'add', Panel, package: '@openagt/projects', projects: [], computer: true }] } })
  }

  test("GitHub's repos follow, under its heading, as the launcher lists them: one here or a project's left out; ticked, it is made a project first, then its folder is copied", async () => {
    const onChange = vi.fn()
    const shop = { id: 'shop-1', path: '/home/me/work/shop', addedAt: '2026-01-01T00:00:00.000Z', name: 'shop', remote: 'github.com/me/shop' }
    renderWithHost(<ReposMenu picked={[{ from: '/home/me/notes', name: 'notes' }]} projects={[shop]} busy={false} onChange={onChange} />, fakeHost('@openagt/git-branches'), withGitHub())
    await openMenu(context())
    const away = await screen.findByRole('option', { name: /recipe-box/ })
    expect(screen.getByText('On GitHub')).toBeTruthy()
    expect(away.textContent).toContain('Private · Not on this computer · @me')
    expect(screen.getAllByRole('option').map(option => option.textContent?.split(/[/\s]|github/)[0])).toEqual(['notes', 'shop', 'vike', 'me'])
    fireEvent.click(away)
    expect(onChange).not.toHaveBeenCalled()
    expect((await screen.findByRole('dialog', { name: 'Add github.com/me/recipe-box' })).getAttribute('data-host')).toBe('@openagt/projects')
    fireEvent.click(await screen.findByRole('button', { name: 'Add it' }))
    expect(added).toHaveBeenCalledWith('github.com/me/recipe-box')
    expect(onChange).toHaveBeenLastCalledWith([{ from: '/home/me/notes', name: 'notes' }, { from: '/home/me/recipe-box', name: 'recipe-box' }])
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Add/ })).toBeNull())
  })
})
