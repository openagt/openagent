import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { NO_PROJECT, PLUGINS_SETTINGS, forgetRemembered, type ModuleCallResult, type ProjectSummary } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { changedAt, type AutoReply, type AutoReplyChange } from '../src/auto-reply.js'
import definition from './index.js'

// Settings › Auto reply (#3467): the boxes of agents' pull requests, for all repos, and each repo with its switch, off at first, and its boxes once it is on.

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
function show(saved: Partial<AutoReply> = {}, { on = projects.map(({ id }) => id), refused }: { on?: string[]; refused?: string } = {}) {
  let kept: AutoReply = { repos: {}, followUps: {}, ...saved }
  const call = vi.fn(async (_projectId: string, name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'autoReply') return { ok: true, output: kept }
    if (refused !== undefined) return { ok: false, error: refused }
    kept = changedAt(ON, kept, input as AutoReplyChange)
    return { ok: true, output: null }
  })
  renderWithHost(<AutoReplySettings projects={on.map(id => ({ id, name: id }))} />, fakeHost('@openagt/github-auto-reply', { call: call as never, openSettings }))
  return { saves: () => call.mock.calls.filter(([, name]) => name === 'saveAutoReply').map(([projectId, , input]) => [projectId, input]) }
}

const row = (repo: string) => screen.findByRole('listitem', { name: repo })
const switchOf = async (repo: string) => within(await row(repo)).getByRole('switch')
const boxesIn = (part: HTMLElement) => within(part).queryAllByRole('checkbox').map(box => [box.closest('label')!.textContent, box.getAttribute('aria-checked') === 'true'])
const boxes = async (repo: string) => boxesIn(await row(repo))
const pulls = () => screen.findByRole('region', { name: "Continue an agent's pull request after" })

test('the module adds Settings › Auto reply, among the settings of the computer', () => {
  expect(definition.hooks['ui.view']!.map(view => [view.place, view.id, 'person' in view && view.person])).toContainEqual(['settings.section', 'auto-reply', true])
})

test('each GitHub repo of the projects is there once, off at first, with no box in sight', async () => {
  projects = [project('telefunc', 'github.com/telefunc/telefunc'), project('vike', 'github.com/vikejs/vike'), project('vike-2', 'github.com/vikejs/vike'), project('local'), project('lab', 'gitlab.com/me/lab')]
  show()
  await row('telefunc/telefunc')
  expect(screen.getAllByRole('listitem').map(item => item.getAttribute('aria-label'))).toEqual(['telefunc/telefunc', 'vikejs/vike'])
  for (const one of screen.getAllByRole('switch')) expect(one.getAttribute('aria-checked')).toBe('false')
  expect([await boxes('telefunc/telefunc'), await boxes('vikejs/vike')]).toEqual([[], []])
})

test("after what agents go on with their pull requests is one row of boxes for all repos, all ticked at first, each saved alone; also with no project", async () => {
  projects = []
  const { saves } = show({}, { on: [] })
  expect(boxesIn(await pulls())).toEqual([['Failed checks', true], ['Conflicts', true], ['Commits by people', true], ['Its merge', true]])
  expect(screen.queryByRole('list')).toBeNull()
  fireEvent.click(within(await pulls()).getByRole('checkbox', { name: 'Conflicts' }))
  expect((await within(await pulls()).findByRole('status')).textContent).toBe('Saved')
  expect(saves()).toEqual([[NO_PROJECT, { followUp: 'conflicts', on: false }]])
  expect(boxesIn(await pulls()).filter(([, ticked]) => !ticked)).toEqual([['Conflicts', false]])
})

test('switched on, a repo shows its boxes, all ticked; each is saved alone, as it is pressed; switched off, they are out of sight', async () => {
  projects = [project('telefunc', 'github.com/telefunc/telefunc'), project('vike', 'github.com/vikejs/vike')]
  const { saves } = show()
  fireEvent.click(await switchOf('telefunc/telefunc'))
  expect(await boxes('telefunc/telefunc')).toEqual([['Issues by people', true], ['Issues by agents', true], ['Discussions', true]])
  expect(await boxes('vikejs/vike')).toEqual([])
  expect((await within(await row('telefunc/telefunc')).findByRole('status')).textContent).toBe('Saved')
  fireEvent.click(within(await row('telefunc/telefunc')).getByRole('checkbox', { name: 'Issues by agents' }))
  await waitFor(() => expect(saves()).toHaveLength(2))
  expect(saves()).toEqual([['telefunc', { repo: 'github.com/telefunc/telefunc', on: true }], ['telefunc', { repo: 'github.com/telefunc/telefunc', box: 'agentIssues', on: false }]])
  expect((await boxes('telefunc/telefunc')).filter(([, ticked]) => !ticked)).toEqual([['Issues by agents', false]])
  fireEvent.click(await switchOf('telefunc/telefunc'))
  expect(await boxes('telefunc/telefunc')).toEqual([])
})

test("where the project's GitHub replies are off, its repo says so and cannot be switched, and leads to the project's plugins", async () => {
  projects = [project('vike', 'github.com/vikejs/vike'), project('telefunc', 'github.com/telefunc/telefunc')]
  show({ repos: { 'github.com/vikejs/vike': { on: ON } } }, { on: ['telefunc'] })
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
