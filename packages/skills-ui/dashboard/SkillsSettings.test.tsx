import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { ListedSkill, SkillStanding } from './calls.js'
import { SkillsSettings, sourceSaid } from './SkillsSettings.js'

// Settings › Skills, its server part's answers as a test gives them: the skills installed on the
// computer, which it changes as the calls say, and the names of each project's own.

const project = (id: string) => ({ id, name: id, remote: 'github.com/me/project' })

const STYLE: ListedSkill = {
  name: 'human-parsable',
  description: 'Efficiently communicating large amounts of information to humans.',
  on: true,
  source: { address: 'https://github.com/brillout/skills/blob/5452b7b8feba62c171918642f0f3b38ec9cd954d/skills/human-parsable/SKILL.md', commit: '5452b7b8feba62c171918642f0f3b38ec9cd954d' },
  at: new Date().toISOString(),
  differs: [],
}
const NOTES: ListedSkill = { name: 'notes', description: 'Keep notes as you go.', on: false, at: new Date().toISOString(), differs: [] }

function render(given: { projects?: ReturnType<typeof project>[]; installed?: ListedSkill[]; own?: Record<string, string[]>; answers?: Record<string, unknown>; standings?: Record<string, SkillStanding> } = {}) {
  let installed = given.installed ?? []
  const call = vi.fn(async (projectId: string, name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'installedSkills') return { ok: true, output: { skills: installed } }
    if (name === 'projectSkills') {
      const names = given.own?.[projectId]
      return names === undefined ? { ok: false, error: `no answer for ${name} in ${projectId}` } : { ok: true, output: { names } }
    }
    if (name === 'skillStanding') return { ok: true, output: given.standings?.[(input as { name: string }).name] ?? null }
    const answer = given.answers?.[name] ?? { ok: true }
    if (name === 'installSkill' && (answer as { ok: boolean }).ok) installed = [...installed, (answer as { skill: ListedSkill }).skill]
    if (name === 'removeSkill') installed = installed.filter(skill => skill.name !== (input as { name: string }).name)
    return { ok: true, output: answer }
  })
  const projects = given.projects ?? [project('shop')]
  const host = fakeHost('@openagt/skills-ui', { call })
  renderWithHost(<SkillsSettings projects={projects} />, host)
  return Object.assign(call, { host })
}

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

describe('the installed skills', () => {
  test("each one with what it says of itself, where it came from and at which commit, and whether every agent gets it by default", async () => {
    render({ installed: [STYLE, NOTES] })
    const list = await screen.findByRole('list', { name: 'Installed skills' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows[0]!.textContent).toContain('Efficiently communicating large amounts of information to humans.')
    expect(rows[0]!.textContent).toContain('From brillout/skills/skills/human-parsable at 5452b7b')
    expect(rows[1]!.textContent).toContain('Pasted·Added just now')
    expect(screen.getByRole('switch', { name: 'human-parsable: every agent gets it by default' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('switch', { name: 'notes: every agent gets it by default' }).getAttribute('aria-checked')).toBe('false')
    // Only a skill copied from an address can be updated.
    expect(within(rows[0]!).getByRole('button', { name: 'Update' })).toBeTruthy()
    expect(within(rows[1]!).queryByRole('button', { name: 'Update' })).toBeNull()
  })

  test("a row names the projects that have a skill of its name, which their runs get instead; a project's own skills are listed nowhere else, and one that could not be read hides no other's (#2884)", async () => {
    const projects = ['shop', 'blog', 'gone'].map(project)
    render({ projects, installed: [STYLE, NOTES], own: { shop: ['notes', 'human-parsable', 'deploy'], blog: ['notes'] } })
    const rows = within(await screen.findByRole('list', { name: 'Installed skills' })).getAllByRole('listitem')
    await waitFor(() => expect(rows[0]!.textContent).toContain('·shop uses its own copy'))
    expect(rows[1]!.textContent).toContain('·shop and blog use their own copies')
    expect(screen.queryByText('deploy')).toBeNull()
    expect(screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)).toEqual(['Add a skill', 'Installed 2'])
  })

  test('a row names the projects that have it the other way, each a link to its own Skills tab (#3062)', async () => {
    const projects = ['shop', 'blog', 'site'].map(project)
    const { host } = render({ projects, installed: [{ ...STYLE, differs: ['site'] }, { ...NOTES, differs: ['shop', 'blog'] }] })
    const rows = within(await screen.findByRole('list', { name: 'Installed skills' })).getAllByRole('listitem')
    expect(rows[0]!.textContent).toContain('·Off in site')
    expect(rows[1]!.textContent).toContain('·On in shop, blog')
    const blog = within(rows[1]!).getByRole('link', { name: 'blog' })
    expect(blog.getAttribute('href')).toBe('/settings/skills/blog')
    fireEvent.click(blog)
    expect(host.openSettings).toHaveBeenCalledWith('skills', 'blog')
  })

  test('no installed skill asks no project for its own', async () => {
    const call = render({ own: { shop: ['notes'] } })
    await screen.findByText(/No skill is added yet/)
    expect(call.mock.calls.filter(([, name]) => name === 'projectSkills')).toEqual([])
  })

  test('none added says how to add one', async () => {
    render()
    expect(await screen.findByText('No skill is added yet. Add one from its address on GitHub, or paste its SKILL.md.')).toBeTruthy()
  })

  test('its switch changes whether every agent gets it by default; Update fetches it again; Remove asks first', async () => {
    const call = render({ installed: [STYLE] })
    fireEvent.click(await screen.findByRole('switch', { name: 'human-parsable: every agent gets it by default' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'switchSkill', { name: 'human-parsable', on: false }))
    expect(await screen.findByText('Saved')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Update' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'updateSkill', { name: 'human-parsable' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('Remove human-parsable?')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'removeSkill', { name: 'human-parsable' }))
    expect(await screen.findByText(/No skill is added yet/)).toBeTruthy()
  })

  test('its source and its commit are links; the commit is named by its hash, then its place on its branch, with a check for the newest, else Update says the branch it brings (#2919)', async () => {
    const standings: Record<string, SkillStanding> = { 'human-parsable': { name: 'main~1', branch: 'main', newest: false } }
    render({ installed: [STYLE, NOTES], standings })
    const list = within(await screen.findByRole('list', { name: 'Installed skills' }))
    const [row, pasted] = list.getAllByRole('listitem') as [HTMLElement, HTMLElement]
    expect(within(row).getByRole('link', { name: 'brillout/skills/skills/human-parsable' }).getAttribute('href')).toBe(STYLE.source!.address)
    expect((await within(row).findByRole('link', { name: 'main~1' })).getAttribute('href')).toBe('https://github.com/brillout/skills/commits/main')
    expect(within(row).getByRole('link', { name: '5452b7b' }).getAttribute('href')).toBe('https://github.com/brillout/skills/commit/5452b7b8feba62c171918642f0f3b38ec9cd954d')
    expect(row.textContent).toContain('From brillout/skills/skills/human-parsable at 5452b7b (main~1)')
    expect(within(row).getByRole('button', { name: 'Update to main' })).toBeTruthy()
    expect(within(row).queryByRole('img', { name: /Up to date/ })).toBeNull()
    // Pasted: no source, nothing to stand on.
    expect(within(pasted).queryByRole('link')).toBeNull()
    expect(within(pasted).queryByRole('img', { name: /Up to date/ })).toBeNull()
    // Brought to the newest.
    standings['human-parsable'] = { name: 'main', branch: 'main', newest: true }
    forgetRemembered()
    cleanup()
    render({ installed: [STYLE], standings })
    expect(await screen.findByRole('img', { name: 'Up to date with main' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'main' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Update' })).toBeTruthy()
  })

  test('a commit its branch does not hold, or not yet read, is its short hash, linked all the same', async () => {
    render({ installed: [STYLE], standings: { 'human-parsable': { branch: 'main', newest: false } } })
    expect(await screen.findByRole('button', { name: 'Update to main' })).toBeTruthy()
    expect(screen.getByRole('link', { name: '5452b7b' })).toBeTruthy()
  })

  test('an Update that brought nothing new, with no check to say it, says what the skill is already up to date with, until the next press (#2920)', async () => {
    const answers: Record<string, unknown> = { updateSkill: { ok: true, skill: STYLE, changed: false, ref: 'main' } }
    render({ installed: [STYLE], answers })
    const row = within(await screen.findByRole('list', { name: 'Installed skills' })).getByRole('listitem')
    expect(row.textContent).not.toContain('Already up to date')
    fireEvent.click(within(row).getByRole('button', { name: 'Update' }))
    await waitFor(() => expect(row.textContent).toContain('Already up to date with main'))
    answers['updateSkill'] = { ok: true, skill: STYLE, changed: true, ref: 'main' }
    fireEvent.click(within(row).getByRole('button', { name: 'Update' }))
    await waitFor(() => expect(row.textContent).not.toContain('Already up to date'))
  })
})

describe('Update all (#3096)', () => {
  const SECOND: ListedSkill = { ...STYLE, name: 'clear-writing', description: 'Write clearly.' }

  test('it updates every skill copied from an address, one after the other, and says how many it brought something new to', async () => {
    const call = render({ installed: [STYLE, NOTES, SECOND], answers: { updateSkill: { ok: true, skill: STYLE, changed: true, ref: 'main' } } })
    await screen.findByRole('list', { name: 'Installed skills' })
    fireEvent.click(screen.getByRole('button', { name: 'Update all' }))
    const said = await screen.findByRole('status')
    expect(said.textContent).toBe('2 updated')
    // With the check of "✓ Saved" (#3215).
    expect(said.querySelector('svg.text-success')).toBeTruthy()
    // Under the button, at the section's right (#3123).
    expect(said.parentElement?.className).toContain('text-right')
    // Not the pasted one, which has nowhere to update from.
    expect(call.mock.calls.filter(([, name]) => name === 'updateSkill').map(([, , input]) => input)).toEqual([{ name: 'human-parsable' }, { name: 'clear-writing' }])
  })

  test('how many had nothing new stands in parentheses, gray, after how many were updated (#3236)', async () => {
    const call = render({ installed: [STYLE, SECOND] })
    call.mockImplementation(async (_project, name, input): Promise<ModuleCallResult> => {
      if (name === 'installedSkills') return { ok: true, output: { skills: [STYLE, SECOND] } }
      if (name !== 'updateSkill') return { ok: true, output: null }
      return { ok: true, output: { ok: true, skill: STYLE, changed: (input as { name: string }).name === 'human-parsable', ref: 'main' } }
    })
    await screen.findByRole('list', { name: 'Installed skills' })
    fireEvent.click(screen.getByRole('button', { name: 'Update all' }))
    const said = await screen.findByRole('status')
    expect(said.textContent).toBe('1 updated (1 already up to date)')
    expect(said.className).toContain('text-muted-foreground')
    expect(within(said).getByText('1 updated').className).toBe('text-foreground')
  })

  test('nothing new is said so, and a skill that cannot be updated is named with why, the others updated all the same', async () => {
    const call = render({ installed: [STYLE, SECOND] })
    call.mockImplementation(async (_project, name, input): Promise<ModuleCallResult> => {
      if (name === 'installedSkills') return { ok: true, output: { skills: [STYLE, SECOND] } }
      if (name !== 'updateSkill') return { ok: true, output: null }
      return { ok: true, output: (input as { name: string }).name === 'human-parsable' ? { ok: false, error: 'The repository is gone.' } : { ok: true, skill: SECOND, changed: false, ref: 'main' } }
    })
    await screen.findByRole('list', { name: 'Installed skills' })
    fireEvent.click(screen.getByRole('button', { name: 'Update all' }))
    expect((await screen.findByRole('status')).textContent).toBe('1 already up to date')
    const failed = screen.getByRole('alert')
    expect(failed.textContent).toBe('human-parsable: The repository is gone.')
    expect(failed.querySelector('svg')).toBeTruthy()
  })

  test('with one skill to update, or none, there is no such button: the row\'s Update is the same press', async () => {
    render({ installed: [STYLE, NOTES] })
    await screen.findByRole('list', { name: 'Installed skills' })
    expect(screen.queryByRole('button', { name: 'Update all' })).toBeNull()
  })
})

describe('installing', () => {
  test('the form stands over the list of installed skills, and over its heading (#2957)', async () => {
    render({ installed: [STYLE] })
    const list = await screen.findByRole('list', { name: 'Installed skills' })
    const form = screen.getByRole('form', { name: 'Add a skill' })
    const heading = screen.getByRole('heading', { name: 'Installed 1' })
    expect(form.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(heading.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('from its address: Add asks whether every agent gets it by default, and adds it so', async () => {
    const call = render({ answers: { installSkill: { ok: true, skill: STYLE } } })
    const install = screen.getByRole('button', { name: 'Add' })
    expect(install.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText(/The address of its SKILL.md/), { target: { value: STYLE.source!.address } })
    fireEvent.click(install)
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Apply it to every agent by default?')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Yes, every agent' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'installSkill', { address: STYLE.source!.address, on: true }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(await screen.findByRole('switch', { name: 'human-parsable: every agent gets it by default' })).toBeTruthy()
    expect((screen.getByLabelText(/The address of its SKILL.md/) as HTMLInputElement).value).toBe('')
  })

  test('pasted, off by default: no run gets it until a project, a profile or a session turns it on', async () => {
    const call = render({ answers: { installSkill: { ok: true, skill: NOTES } } })
    fireEvent.click(screen.getByRole('radio', { name: 'Paste' }))
    const text = '---\nname: notes\ndescription: Keep notes as you go.\n---\n'
    fireEvent.change(screen.getByLabelText(/Its SKILL.md/), { target: { value: text } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'No, only where turned on' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'installSkill', { text, on: false }))
  })

  test('once added, the keyboard is in the emptied field, as Add is disabled by then; a Cancel gives it back to Add', async () => {
    render({ answers: { installSkill: { ok: true, skill: STYLE } } })
    const field = screen.getByLabelText(/The address of its SKILL.md/)
    const add = screen.getByRole('button', { name: 'Add' })
    fireEvent.change(field, { target: { value: STYLE.source!.address } })
    add.focus()
    fireEvent.click(add)
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(document.activeElement).toBe(add))
    fireEvent.click(add)
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, every agent' }))
    await waitFor(() => expect(document.activeElement).toBe(field))
  })

  test('a refusal is said in the question, which stays', async () => {
    render({ answers: { installSkill: { ok: false, error: 'There is no SKILL.md there.' } } })
    fireEvent.change(screen.getByLabelText(/The address of its SKILL.md/), { target: { value: 'https://github.com/me/skills/tree/main/nothing' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, every agent' }))
    expect((await within(screen.getByRole('alertdialog')).findByRole('alert')).textContent).toBe('There is no SKILL.md there.')
  })
})

test('where an installed skill came from, in a few words', () => {
  expect(sourceSaid('https://github.com/brillout/skills/blob/main/skills/human-parsable/SKILL.md')).toBe('brillout/skills/skills/human-parsable')
  expect(sourceSaid('https://github.com/me/skills/tree/main/style')).toBe('me/skills/style')
  expect(sourceSaid('https://github.com/me/style')).toBe('me/style')
  expect(sourceSaid('https://github.com/me/style/blob/main/SKILL.md')).toBe('me/style')
})
