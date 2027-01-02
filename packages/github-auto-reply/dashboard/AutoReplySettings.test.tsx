import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { NO_PROJECT, PLUGINS_SETTINGS, forgetRemembered, type ModuleCallResult, type ProjectSummary } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { changedAt, type AutoReplies, type AutoReplyChange } from '../src/auto-reply.js'
import definition from './index.js'

// Settings › Auto reply (#3467): each repo with its switch, off at first, and its boxes once it is on.

const project = (id: string, remote?: string): ProjectSummary => ({ id, path: `/p/${id}`, name: id, addedAt: '2027-01-01T00:00:00Z', ...(remote !== undefined ? { remote } : {}) })
let projects: ProjectSummary[] = []
vi.mock('@openagt/ui/module', async original => ({ ...(await original<object>()), useProjects: () => projects }))
const { AutoReplySettings } = await import('./AutoReplySettings.js')

const ON = '2027-01-02T10:00:00.000Z'
const openSettings = vi.fn()

afterEach(() => {
  cleanup()
  forgetRemembered()
  openSettings.mockClear()
})

/** The page, over a server part that keeps `saved`; `on`, the projects with GitHub replies on; each save answered by `refused` where it is given. */
function show(saved: AutoReplies = {}, { on = projects.map(({ id }) => id), refused }: { on?: string[]; refused?: string } = {}) {
  let kept = saved
  const call = vi.fn(async (_projectId: string, name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'autoReplies') return { ok: true, output: kept }
    if (refused !== undefined) return { ok: false, error: refused }
    const { repo, ...change } = input as AutoReplyChange & { repo: string }
    kept = { ...kept, [repo]: changedAt(ON, kept[repo] ?? {}, change) }
    return { ok: true, output: null }
  })
  renderWithHost(<AutoReplySettings projects={on.map(id => ({ id, name: id }))} />, fakeHost('@openagt/github-auto-reply', { call: call as never, openSettings }))
  return { saves: () => call.mock.calls.filter(([, name]) => name === 'saveAutoReply').map(([projectId, , input]) => [projectId, input]) }
}

const row = (repo: string) => screen.findByRole('listitem', { name: repo })
const switchOf = async (repo: string) => within(await row(repo)).getByRole('switch')
const boxes = async (repo: string) => within(await row(repo)).queryAllByRole('checkbox').map(box => [box.closest('label')!.textContent, box.getAttribute('aria-checked') === 'true'])

test('the module adds Settings › Auto reply, among the settings of the computer', () => {
  expect(definition.hooks['ui.view']!.map(view => [view.place, view.id, 'person' in view && view.person])).toContainEqual(['settings.section', 'auto-reply', true])
})

test("each GitHub repo of the projects is there once, then the other repos as one; all off at first, with no box in sight", async () => {
  projects = [project('telefunc', 'github.com/telefunc/telefunc'), project('vike', 'github.com/vikejs/vike'), project('vike-2', 'github.com/vikejs/vike'), project('local'), project('lab', 'gitlab.com/me/lab')]
  show()
  await row('telefunc/telefunc')
  expect(screen.getAllByRole('listitem').map(item => item.getAttribute('aria-label'))).toEqual(['telefunc/telefunc', 'vikejs/vike', 'Other repos'])
  for (const one of screen.getAllByRole('switch')) expect(one.getAttribute('aria-checked')).toBe('false')
  expect(screen.queryByRole('checkbox')).toBeNull()
})

test('switched on, a repo shows its boxes, all ticked; each is saved alone, as it is pressed; switched off, they are out of sight', async () => {
  projects = [project('telefunc', 'github.com/telefunc/telefunc'), project('vike', 'github.com/vikejs/vike')]
  const { saves } = show()
  fireEvent.click(await switchOf('telefunc/telefunc'))
  expect((await boxes('telefunc/telefunc')).map(([name]) => name)).toEqual(['Issues by people', 'Issues by agents', 'Discussions', 'Failed checks', 'Conflicts', 'Commits by people', 'Its merge'])
  expect((await boxes('telefunc/telefunc')).every(([, ticked]) => ticked)).toBe(true)
  expect(await boxes('vikejs/vike')).toEqual([])
  expect((await within(await row('telefunc/telefunc')).findByRole('status')).textContent).toBe('Saved')
  fireEvent.click(within(await row('telefunc/telefunc')).getByRole('checkbox', { name: 'Issues by agents' }))
  await waitFor(() => expect(saves()).toHaveLength(2))
  expect(saves()).toEqual([['telefunc', { repo: 'github.com/telefunc/telefunc', on: true }], ['telefunc', { repo: 'github.com/telefunc/telefunc', trigger: 'agentIssues', on: false }]])
  expect((await boxes('telefunc/telefunc')).filter(([, ticked]) => !ticked)).toEqual([['Issues by agents', false]])
  fireEvent.click(await switchOf('telefunc/telefunc'))
  expect(await boxes('telefunc/telefunc')).toEqual([])
})

test('the other repos have a switch and no box: OpenAgent notices only pushed commits there', async () => {
  projects = []
  const { saves } = show({}, { on: [] })
  fireEvent.click(await switchOf('Other repos'))
  await waitFor(() => expect(saves()).toEqual([[NO_PROJECT, { repo: 'other', on: true }]]))
  expect((await switchOf('Other repos')).getAttribute('aria-checked')).toBe('true')
  expect(await boxes('Other repos')).toEqual([])
})

test("where the project's GitHub replies are off, its repo says so and cannot be switched, and leads to the project's plugins", async () => {
  projects = [project('vike', 'github.com/vikejs/vike'), project('telefunc', 'github.com/telefunc/telefunc')]
  show({ 'github.com/vikejs/vike': { on: ON } }, { on: ['telefunc'] })
  const vike = await row('vikejs/vike')
  expect(vike.textContent).toMatch(/The plugin “GitHub replies” is off in vike\./)
  expect([(await switchOf('vikejs/vike')).getAttribute('aria-checked'), await boxes('vikejs/vike')]).toEqual(['false', []])
  fireEvent.click(within(vike).getByRole('link', { name: 'Turn it on' }))
  expect(openSettings).toHaveBeenCalledWith(PLUGINS_SETTINGS, 'vike')
})

test('a save that was refused says why, and the repo is as it was saved; what could not be read is said', async () => {
  projects = [project('vike', 'github.com/vikejs/vike')]
  show({}, { refused: 'the settings are torn' })
  fireEvent.click(await switchOf('vikejs/vike'))
  expect((await screen.findByRole('alert')).textContent).toBe('Could not save it: the settings are torn')
  expect((await switchOf('vikejs/vike')).getAttribute('aria-checked')).toBe('false')
  cleanup()
  forgetRemembered()
  renderWithHost(<AutoReplySettings projects={[]} />, fakeHost('@openagt/github-auto-reply', { call: async () => ({ ok: false, error: 'torn' }) }))
  expect((await screen.findByRole('alert')).textContent).toBe('Could not read what is on.')
})
