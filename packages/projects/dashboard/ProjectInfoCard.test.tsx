import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { fakeHost, renderWithHost, ShellProjectsContext } from '@openagt/ui/module/testing'
import { forgetRemembered, PROJECT_SETTINGS, type ProjectSummary } from '@openagt/ui/module'

const readAbout = vi.hoisted(() => vi.fn())
const readIdentityRights = vi.hoisted(() => vi.fn())
const readCheckouts = vi.hoisted(() => vi.fn())
vi.mock('./calls.js', () => ({
  readAbout: (_host: unknown, projectIds: string[]) => readAbout(projectIds),
  readCheckouts: (_host: unknown, projectIds: string[]) => readCheckouts(projectIds),
  readIdentityRights: () => readIdentityRights(),
}))

const { ProjectInfoCard } = await import('./ProjectInfoCard.js')

const ADDED = '2026-11-01T00:00:00.000Z'
const SHOP: ProjectSummary = { id: 'shop-1', path: '/home/me/shop', addedAt: ADDED, name: 'shop', label: 'The shop', description: 'Our shop.\nIt sells hats.', remote: 'github.com/me/shop', repos: ['github.com/vikejs/vike'], lastActivityAt: new Date().toISOString() }
const PLATFORM: ProjectSummary = { id: 'tp-2', path: '/home/me/ticket-platform', addedAt: ADDED, name: 'ticket-platform', remote: 'git.example.com/me/ticket-platform', repos: ['github.com/a/one', 'github.com/a/two', 'github.com/a/three', 'github.com/a/four'] }
const LOCAL: ProjectSummary = { id: 'notes-3', path: '/home/me/notes', addedAt: ADDED, name: 'notes' }

function shown(listed: ProjectSummary[], picked: ProjectSummary[] = listed) {
  const host = fakeHost('@openagt/projects')
  renderWithHost(
    <ShellProjectsContext.Provider value={listed}>
      <ProjectInfoCard projects={picked.map(project => ({ id: project.id, name: project.name }))} />
    </ShellProjectsContext.Provider>,
    host,
  )
  return host
}

const row = (name: string) => screen.getByRole('listitem', { name })

beforeEach(() => {
  readAbout.mockResolvedValue({ about: { 'tp-2': { text: 'Sells tickets to events.', from: 'README.md' } } })
  readIdentityRights.mockResolvedValue({ mayChange: true })
  readCheckouts.mockResolvedValue({ checkouts: { 'shop-1': { count: 67, bytes: 1.7 * 1024 ** 3 }, 'tp-2': { count: 1 }, 'notes-3': { count: 0, bytes: 0 } } })
})
afterEach(() => {
  cleanup()
  forgetRemembered()
  vi.clearAllMocks()
})

test('every project shown, each with what it is: the description written, else the one read and where from, else none', async () => {
  shown([SHOP, PLATFORM, LOCAL])
  expect(screen.getByRole('heading', { name: /^Projects/ })).toBeTruthy()
  expect(readAbout).toHaveBeenCalledWith(['shop-1', 'tp-2', 'notes-3'])
  expect(within(row('The shop')).getByText(/Our shop\./).textContent).toBe('Our shop.\nIt sells hats.')
  await waitFor(() => expect(within(row('ticket-platform')).getByText('Sells tickets to events.')).toBeTruthy())
  expect(within(row('ticket-platform')).getByText('from README.md')).toBeTruthy()
  expect(within(row('notes')).getByText(/No description/)).toBeTruthy()
})

test("a row's facts: its repository as a link where its host has pages, the repos beside it, its folder to copy, its last session and when it was added", async () => {
  shown([SHOP, PLATFORM, LOCAL])
  const shop = row('The shop')
  // The name the person gave it, then its repository's.
  expect(within(shop).getByText('shop')).toBeTruthy()
  expect(within(shop).getByRole('link', { name: 'me/shop' }).getAttribute('href')).toBe('https://github.com/me/shop')
  expect(within(shop).getByRole('link', { name: 'vikejs/vike' }).getAttribute('href')).toBe('https://github.com/vikejs/vike')
  expect(within(shop).getByText(/^Last session/)).toBeTruthy()
  expect(within(shop).getByText(/^Added /)).toBeTruthy()
  expect(within(shop).getByText('/home/me/shop')).toBeTruthy()
  expect(within(shop).getByRole('button', { name: 'Copy folder path' })).toBeTruthy()
  // A host with no pages known is said, not linked; past three repos beside it, how many.
  const platform = row('ticket-platform')
  expect(within(platform).getByText('git.example.com/me/ticket-platform')).toBeTruthy()
  expect(within(platform).getAllByRole('link').map(link => link.textContent)).toEqual(['ticket-platform'])
  expect(within(platform).getByText('+ 4 repos')).toBeTruthy()
  expect(within(row('notes')).getByText('Local only')).toBeTruthy()
})

test("a project's name opens its page; No description's Write one opens Settings › Project, for whoever may change it", async () => {
  const host = shown([SHOP, LOCAL])
  const name = within(row('The shop')).getByRole('link', { name: 'The shop' })
  expect(name.getAttribute('href')).toBe('/shop-1')
  fireEvent.click(name)
  expect(host.openProject).toHaveBeenCalledWith('shop-1')
  const write = await within(row('notes')).findByRole('link', { name: 'Write one' })
  expect(write.getAttribute('href')).toBe('/settings/project/notes-3')
  fireEvent.click(write)
  expect(host.openSettings).toHaveBeenCalledWith(PROJECT_SETTINGS, 'notes-3')
})

test('a teammate is offered no Write one', async () => {
  readIdentityRights.mockResolvedValue({ mayChange: false })
  shown([LOCAL])
  await waitFor(() => expect(readIdentityRights).toHaveBeenCalled())
  await waitFor(() => expect(within(row('notes')).getByText('No description')).toBeTruthy())
  expect(screen.queryByRole('link', { name: 'Write one' })).toBeNull()
})

test("on a project's page, that one alone, titled Project; with no project, no card", () => {
  shown([SHOP, LOCAL], [LOCAL])
  expect(screen.getByRole('heading', { name: 'Project' })).toBeTruthy()
  expect(screen.queryByRole('listitem', { name: 'The shop' })).toBeNull()
  cleanup()
  const { container } = renderWithHost(
    <ShellProjectsContext.Provider value={[]}>
      <ProjectInfoCard projects={[]} />
    </ShellProjectsContext.Provider>,
    fakeHost('@openagt/projects'),
  )
  expect(container.textContent).toBe('')
})

test("a row says how many folders its sessions keep and the disk they take; none for a project with none (#2608)", async () => {
  shown([SHOP, PLATFORM, LOCAL])
  await waitFor(() => expect(within(row('The shop')).getByText('67 session folders take 1.7 GB')).toBeTruthy())
  expect(readCheckouts).toHaveBeenCalledWith(['shop-1', 'tp-2', 'notes-3'])
  // Not measured: the count alone.
  expect(within(row('ticket-platform')).getByText('1 session folder')).toBeTruthy()
  expect(within(row('notes')).queryByText(/session folder/)).toBeNull()
})
