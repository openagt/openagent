import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { fakeHost, mountedOf, onProjectsChanged, renderWithHost, ShellProjectsContext } from '@openagt/ui/module/testing'
import { forgetRemembered, type ProjectSummary, type UiWhereRepo } from '@openagt/ui/module'
import { PROJECT_COLORS } from '@openagt/plugins/browser'

const changeIdentity = vi.hoisted(() => vi.fn())
const readIdentityRights = vi.hoisted(() => vi.fn())
const findPictures = vi.hoisted(() => vi.fn())
const readAbout = vi.hoisted(() => vi.fn())
const removeProject = vi.hoisted(() => vi.fn(async (_projectId: string, _files: boolean) => ({})))
vi.mock('./calls.js', () => ({
  changeIdentity: (_host: unknown, projectId: string, change: object) => changeIdentity(projectId, change),
  readIdentityRights: () => readIdentityRights(),
  findPictures: (_host: unknown, projectId: string) => findPictures(projectId),
  readAbout: (_host: unknown, projectIds: string[]) => readAbout(projectIds),
  removeProject: (_host: unknown, projectId: string, files: boolean) => removeProject(projectId, files),
  readRepos: async () => ({ repos: [{ path: '/home/me/oss/lib', name: 'lib', url: 'https://github.com/me/lib.git' }], loading: false, canAddFolder: false, projects: [] }),
}))

const { ProjectSettings, colorOf, initialsOf, repoName, sizedSvg } = await import('./ProjectSettings.js')

/** A canvas's drawing as the tests stand it in: what is drawn, and its pixels, all opaque or all see-through. */
const canvasOf = (alpha: number) => ({ drawImage: vi.fn(), clearRect: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(96 * 96 * 4).fill(alpha) }) })
const { default: projectsUi } = await import('./index.js')

const SHOP: ProjectSummary = { id: 'shop-1', path: '/home/me/shop', addedAt: '2026-11-27T00:00:00.000Z', name: 'shop', remote: 'github.com/me/shop', repos: ['github.com/vikejs/vike'] }

/** The modules beside the page: this one's repos on this computer, and GitHub's. */
function modules(github: UiWhereRepo[], unreached?: string) {
  const own = (projectsUi.hooks['ui.option'] ?? []).filter(option => option.place === 'project.repos').map(option => ({ ...option, package: '@openagt/projects', projects: [], computer: true as const }))
  const hosted = { place: 'project.repos' as const, id: 'github', label: 'On GitHub', order: 10, repos: async () => ({ repos: github, ...(unreached !== undefined ? { unreached } : {}) }), package: '@openagt/github', projects: [], computer: true as const }
  return mountedOf({ options: { 'project.repos': [...own, hosted] } })
}

function shown(project: ProjectSummary = SHOP, github: UiWhereRepo[] = [], unreached?: string) {
  renderWithHost(
    <ShellProjectsContext.Provider value={[project]}>
      <ProjectSettings projects={[{ id: project.id, name: project.name }]} />
    </ShellProjectsContext.Provider>,
    fakeHost('@openagt/projects'),
    modules(github, unreached),
  )
}

const changes: unknown[] = []
let stop = () => {}
beforeEach(() => {
  changeIdentity.mockResolvedValue({ ok: true })
  readIdentityRights.mockResolvedValue({ mayChange: true })
  readAbout.mockResolvedValue({ about: {} })
  stop = onProjectsChanged(change => void changes.push(change))
})
afterEach(() => {
  stop()
  changes.length = 0
  cleanup()
  forgetRemembered()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test("a project's mark is its picture, or its first letters on a colour that is its own every time", () => {
  expect(initialsOf('openagent')).toBe('OP')
  expect(initialsOf('Open Agent')).toBe('OA')
  expect(initialsOf('my-shop')).toBe('MS')
  expect(colorOf({ id: 'shop-1' })).toBe(colorOf({ id: 'shop-1' }))
  expect(PROJECT_COLORS).toContain(colorOf({ id: 'shop-1' }))
  expect(colorOf({ id: 'shop-1', color: PROJECT_COLORS[5] })).toBe(PROJECT_COLORS[5])
  expect(repoName('github.com/vikejs/vike')).toBe('vikejs/vike')
})

test("the repos: the project's own first, where the agent starts, then each one beside it with a press that takes it off", async () => {
  shown()
  const rows = (await screen.findByRole('list', { name: 'Repos' })).querySelectorAll('li')
  expect([...rows].map(row => row.textContent)).toEqual(['me/shopagent starts here/home/me/shop', 'vikejs/vikegithub.com/vikejs/vike'])
  fireEvent.click(screen.getByRole('button', { name: 'Remove github.com/vikejs/vike' }))
  await waitFor(() => expect(changeIdentity).toHaveBeenCalledWith('shop-1', { repos: [] }))
  await waitFor(() => expect(screen.queryByText('vikejs/vike')).toBeNull())
  expect(changes).toEqual([{ changed: 'shop-1' }])
})

test('Add repo lists the repos here and on GitHub by their addresses, leaves out the ones the project has, and takes an address pasted', async () => {
  shown(SHOP, [
    { address: 'github.com/vikejs/vike', label: 'vikejs/vike' },
    { address: 'github.com/me/shop', label: 'me/shop' },
    { address: 'github.com/me/agent', label: 'me/agent', private: true },
  ])
  const add = await screen.findByRole('combobox', { name: 'Add repo' })
  await waitFor(() => {
    if (add.getAttribute('aria-expanded') !== 'true') fireEvent.click(add)
    expect(add.getAttribute('aria-expanded')).toBe('true')
  })
  await waitFor(() => expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['libgithub.com/me/lib', 'me/agentgithub.com/me/agent']))
  fireEvent.click(screen.getByRole('option', { name: /me\/agent/ }))
  await waitFor(() => expect(changeIdentity).toHaveBeenCalledWith('shop-1', { repos: ['github.com/vikejs/vike', 'github.com/me/agent'] }))

  await waitFor(() => {
    if (add.getAttribute('aria-expanded') !== 'true') fireEvent.click(add)
    expect(add.getAttribute('aria-expanded')).toBe('true')
  })
  fireEvent.change(screen.getByRole('combobox', { name: 'Search repos' }), { target: { value: 'https://github.com/brillout/telefunc' } })
  fireEvent.click(await screen.findByRole('option', { name: /Add github\.com\/brillout\/telefunc/ }))
  await waitFor(() => expect(changeIdentity).toHaveBeenLastCalledWith('shop-1', { repos: ['github.com/vikejs/vike', 'github.com/me/agent', 'github.com/brillout/telefunc'] }))
})

test('Add repo says why it lists nothing, and that no repo has a name only once one is typed', async () => {
  // The one repo on this computer is the project's already.
  shown({ ...SHOP, repos: ['github.com/me/lib'] }, [], 'GitHub did not answer.')
  const add = await screen.findByRole('combobox', { name: 'Add repo' })
  await waitFor(() => {
    if (add.getAttribute('aria-expanded') !== 'true') fireEvent.click(add)
    expect(add.getAttribute('aria-expanded')).toBe('true')
  })
  expect(await screen.findByText('GitHub did not answer.')).toBeTruthy()
  expect(screen.queryByText(/No repo by that name/)).toBeNull()
  fireEvent.change(screen.getByRole('combobox', { name: 'Search repos' }), { target: { value: 'zzz' } })
  expect(await screen.findByText('No repo by that name. Paste its address to add it.')).toBeTruthy()
  cleanup()
  forgetRemembered()
  shown({ ...SHOP, repos: ['github.com/me/lib'] })
  const again = await screen.findByRole('combobox', { name: 'Add repo' })
  await waitFor(() => {
    if (again.getAttribute('aria-expanded') !== 'true') fireEvent.click(again)
    expect(again.getAttribute('aria-expanded')).toBe('true')
  })
  expect(await screen.findByText(/^No repos to list\./)).toBeTruthy()
})

test('by keyboard: Enter in the name keeps the keyboard there, and a repo taken off leaves it in the repos', async () => {
  shown()
  const name = (await screen.findByLabelText('Name')) as HTMLInputElement
  let answer = (_: { ok: boolean }) => {}
  changeIdentity.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)))
  name.focus()
  fireEvent.change(name, { target: { value: 'The shop' } })
  fireEvent.submit(name.closest('form')!)
  await waitFor(() => expect(changeIdentity).toHaveBeenCalled())
  expect([name.disabled, name.readOnly]).toEqual([false, true])
  answer({ ok: true })
  await waitFor(() => expect(name.readOnly).toBe(false))
  screen.getByRole('button', { name: 'Remove github.com/vikejs/vike' }).focus()
  fireEvent.click(screen.getByRole('button', { name: 'Remove github.com/vikejs/vike' }))
  await waitFor(() => expect(screen.queryByText('vikejs/vike')).toBeNull())
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Add repo'))
})

test("the name is saved trimmed, an empty one gives back its repository's, and the colour is one of the swatches", async () => {
  shown({ ...SHOP, label: 'Shop' })
  const name = await screen.findByLabelText('Name')
  const saveName = () => fireEvent.click(within(name.closest('form')!).getByRole('button', { name: 'Save' }))
  expect((name as HTMLInputElement).value).toBe('Shop')
  fireEvent.change(name, { target: { value: '  The shop  ' } })
  saveName()
  await waitFor(() => expect(changeIdentity).toHaveBeenCalledWith('shop-1', { label: 'The shop' }))
  await waitFor(() => expect(screen.getAllByText('The shop').length).toBeGreaterThan(0))
  // Said by the name's own row, until it is typed into again.
  expect(within(name.closest('form')!).getByRole('status').textContent).toBe('Saved')
  fireEvent.change(name, { target: { value: ' ' } })
  expect(screen.queryByRole('status')).toBeNull()
  saveName()
  await waitFor(() => expect(changeIdentity).toHaveBeenLastCalledWith('shop-1', { label: null }))

  const swatches = screen.getAllByRole('radio')
  expect(swatches).toHaveLength(PROJECT_COLORS.length)
  expect(swatches.filter(swatch => swatch.getAttribute('aria-checked') === 'true').map(swatch => swatch.getAttribute('aria-label'))).toEqual([`Colour ${colorOf(SHOP)}`])
  const other = PROJECT_COLORS.find(one => one !== colorOf(SHOP))!
  fireEvent.click(screen.getByRole('radio', { name: `Colour ${other}` }))
  await waitFor(() => expect(changeIdentity).toHaveBeenLastCalledWith('shop-1', { color: other }))
  await waitFor(() => expect(screen.getByRole('radio', { name: `Colour ${other}` }).getAttribute('aria-checked')).toBe('true'))
  expect(within(screen.getByRole('radiogroup', { name: 'Logo colour' }).parentElement!).getByRole('status').textContent).toBe('Saved')
})

test('a picture picked is drawn into a 96 square, its middle kept, and saved; Remove picture takes it off', async () => {
  const bitmap = { width: 300, height: 200, close: vi.fn() }
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
  const canvas = canvasOf(255)
  const drawImage = canvas.drawImage
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,UklGRg==')
  shown()
  const file = new File(['x'], 'logo.png', { type: 'image/png' })
  fireEvent.change(await screen.findByLabelText('Picture file'), { target: { files: [file] } })
  await waitFor(() => expect(changeIdentity).toHaveBeenCalledWith('shop-1', { logo: 'data:image/webp;base64,UklGRg==' }))
  // A picture with a background of its own fills the square.
  expect(drawImage.mock.calls).toEqual([[bitmap, 50, 0, 200, 200, 0, 0, 96, 96]])
  // A picture is drawn alone, as the rail draws it: no colour to pick while it is there.
  await screen.findByRole('button', { name: 'Remove picture' })
  expect(screen.queryByRole('radiogroup', { name: 'Logo colour' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }))
  await waitFor(() => expect(changeIdentity).toHaveBeenLastCalledWith('shop-1', { logo: null }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull())
  expect(screen.getByRole('radiogroup', { name: 'Logo colour' })).toBeTruthy()
})

test("Automatically find takes the first found picture the browser draws about square, saves it, and says where it came from; with none, it says so", async () => {
  // The folder's best is a wordmark, three times wider than high: the square icon after it is taken.
  const sizes = [{ width: 300, height: 100 }, { width: 180, height: 180 }]
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ ...sizes.shift()!, close: vi.fn() })))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvasOf(255) as unknown as CanvasRenderingContext2D)
  const drawnAs = ['data:image/webp;base64,V09SRA==', 'data:image/webp;base64,U1FVQVJF']
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => drawnAs.shift()!)
  const png = (from: string) => ({ from, type: 'image/png', data: btoa('png') })
  findPictures.mockResolvedValueOnce({ pictures: [png('logo.png'), png('public/apple-touch-icon.png')] })
  shown()
  fireEvent.click(await screen.findByRole('button', { name: 'Automatically find' }))
  await waitFor(() => expect(changeIdentity).toHaveBeenCalledWith('shop-1', { logo: 'data:image/webp;base64,U1FVQVJF' }))
  expect(findPictures).toHaveBeenCalledWith('shop-1')
  expect(await screen.findByText('Found public/apple-touch-icon.png in the project’s folder.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Remove picture' })).toBeTruthy()
  // Nothing found: nothing changes, and it says so.
  findPictures.mockResolvedValueOnce({ pictures: [] })
  fireEvent.click(screen.getByRole('button', { name: 'Automatically find' }))
  expect(await screen.findByText('Found no icon in the project’s folder, and no picture of its owner on GitHub.')).toBeTruthy()
  expect([changeIdentity.mock.calls.length, screen.queryByText(/in the project’s folder\.$/)]).toEqual([1, null])
})

test("a mark with nothing behind it is cut to what shows, and drawn the same size every time with a small margin, as Discord shows each", async () => {
  const bitmap = { width: 100, height: 100, close: vi.fn() }
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
  // What shows: a shape 48 wide and 24 high in the square's middle, nothing round it.
  const data = new Uint8ClampedArray(96 * 96 * 4)
  for (let y = 36; y < 60; y++) for (let x = 24; x < 72; x++) data[(y * 96 + x) * 4 + 3] = 255
  const canvas = { ...canvasOf(0), getImageData: () => ({ data }) }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp;base64,UklGRg==')
  shown()
  fireEvent.change(await screen.findByLabelText('Picture file'), { target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } })
  await waitFor(() => expect(changeIdentity).toHaveBeenCalled())
  // The square round it is 48, from 24 to 72 across and 24 to 72 down: 50 of the picture's 100, drawn 80 wide, 8 in.
  expect([canvas.drawImage.mock.calls, canvas.clearRect.mock.calls]).toEqual([
    [
      [bitmap, 0, 0, 100, 100, 0, 0, 96, 96],
      [bitmap, 25, 25, 50, 50, 8, 8, 80, 80],
    ],
    [[0, 0, 96, 96]],
  ])
})

test('an SVG with only a viewBox is given its size, its longer side 192, so it is drawn whole and centred; one with none is left as it is', async () => {
  const sized = async (svg: string) => new DOMParser().parseFromString(await (await sizedSvg(new Blob([svg], { type: 'image/svg+xml' }))).text(), 'image/svg+xml').documentElement
  const wide = await sized('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-326 -326 651.9 325.95"><circle r="1"/></svg>')
  expect([wide.getAttribute('width'), wide.getAttribute('height'), wide.querySelector('circle') !== null]).toEqual(['192', '96', true])
  const none = await sized('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20"/>')
  expect([none.getAttribute('width'), none.getAttribute('height')]).toEqual(['10', '20'])
})

test("the description is saved trimmed, its lines kept; empty, the field shows what the Projects card reads in the project's folder", async () => {
  readAbout.mockResolvedValue({ about: { 'shop-1': { text: 'A shop for Vike apps.', from: 'README.md' } } })
  shown()
  const field = (await screen.findByLabelText('Description')) as HTMLTextAreaElement
  await waitFor(() => expect(field.placeholder).toBe('A shop for Vike apps.'))
  expect(readAbout).toHaveBeenCalledWith(['shop-1'])
  expect(screen.getByText(/^Shown on the Overview’s Projects card\. Leave empty to use the one in README\.md/)).toBeTruthy()
  const save = () => fireEvent.click(within(field.closest('form')!).getByRole('button', { name: 'Save' }))
  fireEvent.change(field, { target: { value: '  Our shop.\nIt sells hats.  ' } })
  save()
  await waitFor(() => expect(changeIdentity).toHaveBeenCalledWith('shop-1', { description: 'Our shop.\nIt sells hats.' }))
  expect((await screen.findByRole('status')).textContent).toBe('Saved')
  await waitFor(() => expect(field.value).toBe('Our shop.\nIt sells hats.'))
  expect(changes).toEqual([{ changed: 'shop-1' }])
  fireEvent.change(field, { target: { value: '   ' } })
  save()
  await waitFor(() => expect(changeIdentity).toHaveBeenLastCalledWith('shop-1', { description: null }))
})

test("a change the server refuses says why and shows nothing changed", async () => {
  changeIdentity.mockResolvedValue({ ok: false, error: "Only @ada changes a project's name, description, logo and repos." })
  shown()
  fireEvent.click(await screen.findByRole('button', { name: 'Remove github.com/vikejs/vike' }))
  expect(await screen.findByText("Only @ada changes a project's name, description, logo and repos.")).toBeTruthy()
  expect(screen.getByText('vikejs/vike')).toBeTruthy()
  expect(changes).toEqual([])
})

test("a teammate sees the project's name, description, logo and repos, and changes none of them", async () => {
  readIdentityRights.mockResolvedValue({ mayChange: false })
  shown()
  expect(await screen.findByText(/Only an owner of this computer can change this\./)).toBeTruthy()
  expect((screen.getByLabelText('Name') as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByLabelText('Description') as HTMLTextAreaElement).disabled).toBe(true)
  expect(screen.getAllByRole('radio').every(swatch => (swatch as HTMLButtonElement).disabled)).toBe(true)
  expect((screen.getByRole('button', { name: 'Upload picture' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByRole('button', { name: 'Remove github.com/vikejs/vike' })).toBeNull()
  expect(screen.queryByRole('combobox', { name: 'Add repo' })).toBeNull()
})

test('Remove project…, last and apart, asks first: Cancel keeps the project and gives the keyboard back; Remove takes it off, and Done tells the shell', async () => {
  shown()
  const press = await screen.findByRole('button', { name: 'Remove project…' })
  // A press takes the keyboard, as a browser gives it.
  press.focus()
  fireEvent.click(press)
  const question = await screen.findByRole('alertdialog')
  expect(question.textContent).toMatch(/Remove the project shop\?/)
  fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(removeProject).not.toHaveBeenCalled()
  await waitFor(() => expect(document.activeElement).toBe(press))
  fireEvent.click(press)
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
  await waitFor(() => expect(screen.getByRole('alertdialog').textContent).toMatch(/Project removed/))
  expect(removeProject).toHaveBeenCalledWith('shop-1', false)
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  await waitFor(() => expect(changes).toContainEqual({ removed: 'shop-1' }))
})
