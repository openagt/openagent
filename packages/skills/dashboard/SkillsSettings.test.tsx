import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { InstalledSkill, ProjectSkills, SkillStanding } from './calls.js'
import { SkillsSettings, sourceSaid } from './SkillsSettings.js'

// Settings › Skills, its server part's answers as a test gives them: the skills installed on the
// computer, which it changes as the calls say, and each project's own, or why they could not be read.

const project = (id: string) => ({ id, name: id, remote: 'github.com/me/project' })

const STYLE: InstalledSkill = {
  name: 'human-parsable',
  description: 'Efficiently communicating large amounts of information to humans.',
  on: true,
  source: { address: 'https://github.com/brillout/skills/blob/5452b7b8feba62c171918642f0f3b38ec9cd954d/skills/human-parsable/SKILL.md', commit: '5452b7b8feba62c171918642f0f3b38ec9cd954d' },
  at: new Date().toISOString(),
}
const NOTES: InstalledSkill = { name: 'notes', description: 'Keep notes as you go.', on: false, at: new Date().toISOString() }

function render(given: { projects?: ReturnType<typeof project>[]; installed?: InstalledSkill[]; own?: Record<string, ProjectSkills | string>; answers?: Record<string, unknown>; standings?: Record<string, SkillStanding> } = {}) {
  let installed = given.installed ?? []
  const call = vi.fn(async (projectId: string, name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'installedSkills') return { ok: true, output: { skills: installed } }
    if (name === 'projectSkills') {
      const answer = given.own?.[projectId]
      if (answer === undefined) return { ok: false, error: `no answer for ${name} in ${projectId}` }
      return typeof answer === 'string' ? { ok: false, error: answer } : { ok: true, output: answer }
    }
    if (name === 'skillStanding') return { ok: true, output: given.standings?.[(input as { name: string }).name] ?? null }
    const answer = given.answers?.[name] ?? { ok: true }
    if (name === 'installSkill' && (answer as { ok: boolean }).ok) installed = [...installed, (answer as { skill: InstalledSkill }).skill]
    if (name === 'removeSkill') installed = installed.filter(skill => skill.name !== (input as { name: string }).name)
    return { ok: true, output: answer }
  })
  const projects = given.projects ?? [project('shop')]
  renderWithHost(<SkillsSettings projects={projects} />, fakeHost('@openagt/skills', { call }))
  return call
}

afterEach(() => {
  cleanup()
  forgetRemembered()
  localStorage.clear()
})

describe('the installed skills', () => {
  test("each one with what it says of itself, where it came from and at which commit, and whether every agent gets it by default; a project's own skill of its name is said to take its place", async () => {
    render({ installed: [STYLE, NOTES], own: { shop: { skills: [{ name: 'notes', description: 'The shop’s notes.', command: false }, { name: 'deploy', command: true }], startBranch: 'main' } } })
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
    const own = await screen.findByRole('list', { name: 'Skills of shop' })
    expect(within(own).getAllByRole('listitem').map(row => row.textContent)).toEqual(['notesThe shop’s notes.In place of the installed one', 'deploy/deploy'])
  })

  test('none added says how to add one', async () => {
    render({ own: { shop: { skills: [] } } })
    expect(await screen.findByText('No skill is added yet. Add one from its address on GitHub, or paste its SKILL.md.')).toBeTruthy()
    expect(await screen.findByText('shop keeps none yet.')).toBeTruthy()
  })

  test('its switch changes whether every agent gets it by default; Update fetches it again; Remove asks first', async () => {
    const call = render({ installed: [STYLE], own: { shop: { skills: [] } } })
    fireEvent.click(await screen.findByRole('switch', { name: 'human-parsable: every agent gets it by default' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'switchSkill', { name: 'human-parsable', on: false }))
    fireEvent.click(screen.getByRole('button', { name: 'Update' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'updateSkill', { name: 'human-parsable' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('Remove human-parsable?')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'removeSkill', { name: 'human-parsable' }))
    expect(await screen.findByText(/No skill is added yet/)).toBeTruthy()
  })

  test('its source and its commit are links; the commit is named by its place on its branch, with a check for the newest, else Update says the branch it brings (#2919)', async () => {
    const standings: Record<string, SkillStanding> = { 'human-parsable': { name: 'main~1', branch: 'main', newest: false } }
    render({ installed: [STYLE, NOTES], own: { shop: { skills: [] } }, standings })
    const list = within(await screen.findByRole('list', { name: 'Installed skills' }))
    const [row, pasted] = list.getAllByRole('listitem') as [HTMLElement, HTMLElement]
    expect(within(row).getByRole('link', { name: 'brillout/skills/skills/human-parsable' }).getAttribute('href')).toBe(STYLE.source!.address)
    expect((await within(row).findByRole('link', { name: 'main~1' })).getAttribute('href')).toBe('https://github.com/brillout/skills/commit/5452b7b8feba62c171918642f0f3b38ec9cd954d')
    expect(within(row).getByRole('button', { name: 'Update to main' })).toBeTruthy()
    expect(within(row).queryByRole('img', { name: /Up to date/ })).toBeNull()
    // Pasted: no source, nothing to stand on.
    expect(within(pasted).queryByRole('link')).toBeNull()
    expect(within(pasted).queryByRole('img', { name: /Up to date/ })).toBeNull()
    // Brought to the newest.
    standings['human-parsable'] = { name: 'main', branch: 'main', newest: true }
    forgetRemembered()
    cleanup()
    render({ installed: [STYLE], own: { shop: { skills: [] } }, standings })
    expect(await screen.findByRole('img', { name: 'Up to date with main' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'main' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Update' })).toBeTruthy()
  })

  test('a commit its branch does not hold, or not yet read, is its short hash, linked all the same', async () => {
    render({ installed: [STYLE], own: { shop: { skills: [] } }, standings: { 'human-parsable': { branch: 'main', newest: false } } })
    expect(await screen.findByRole('button', { name: 'Update to main' })).toBeTruthy()
    expect(screen.getByRole('link', { name: '5452b7b' })).toBeTruthy()
  })

  test('an Update that brought nothing new, with no check to say it, says what the skill is already up to date with, until the next press (#2920)', async () => {
    const answers: Record<string, unknown> = { updateSkill: { ok: true, skill: STYLE, changed: false, ref: 'main' } }
    render({ installed: [STYLE], own: { shop: { skills: [] } }, answers })
    const row = within(await screen.findByRole('list', { name: 'Installed skills' })).getByRole('listitem')
    expect(row.textContent).not.toContain('Already up to date')
    fireEvent.click(within(row).getByRole('button', { name: 'Update' }))
    await waitFor(() => expect(row.textContent).toContain('Already up to date with main'))
    answers['updateSkill'] = { ok: true, skill: STYLE, changed: true, ref: 'main' }
    fireEvent.click(within(row).getByRole('button', { name: 'Update' }))
    await waitFor(() => expect(row.textContent).not.toContain('Already up to date'))
  })
})

describe('installing', () => {
  test('from its address: Add asks whether every agent gets it by default, and adds it so', async () => {
    const call = render({ own: { shop: { skills: [] } }, answers: { installSkill: { ok: true, skill: STYLE } } })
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

  test('pasted, off by default: no run gets it until a profile or a session turns it on', async () => {
    const call = render({ own: { shop: { skills: [] } }, answers: { installSkill: { ok: true, skill: NOTES } } })
    fireEvent.click(screen.getByRole('radio', { name: 'Paste' }))
    const text = '---\nname: notes\ndescription: Keep notes as you go.\n---\n'
    fireEvent.change(screen.getByLabelText(/Its SKILL.md/), { target: { value: text } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'No, only where turned on' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('session', 'installSkill', { text, on: false }))
  })

  test('once added, the keyboard is in the emptied field, as Add is disabled by then; a Cancel gives it back to Add', async () => {
    render({ own: { shop: { skills: [] } }, answers: { installSkill: { ok: true, skill: STYLE } } })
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
    render({ own: { shop: { skills: [] } }, answers: { installSkill: { ok: false, error: 'There is no SKILL.md there.' } } })
    fireEvent.change(screen.getByLabelText(/The address of its SKILL.md/), { target: { value: 'https://github.com/me/skills/tree/main/nothing' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, every agent' }))
    expect((await within(screen.getByRole('alertdialog')).findByRole('alert')).textContent).toBe('There is no SKILL.md there.')
  })
})

describe("the projects' own skills", () => {
  test("each project's are under its repository's name, which says what they are; one that could not be read says why", async () => {
    render({ projects: [project('shop'), project('blog')], own: { shop: { skills: [{ name: 'write', command: false, waiting: true }], startBranch: 'main' }, blog: 'EACCES: permission denied' } })
    expect(within(await screen.findByRole('list', { name: 'Skills of shop' })).getAllByRole('listitem').map(row => row.textContent)).toEqual(['writeNot on main yet'])
    expect((await screen.findByText(/could not be read/)).textContent).toBe('The skills of blog could not be read: EACCES: permission denied')
    expect(screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)).toEqual(expect.arrayContaining(['Installed', 'In shop’s repository', 'In blog’s repository']))
    // What they are, under each heading: where the project keeps them, that its runs get them, and that OpenAgent leaves them be.
    const shop = screen.getByRole('region', { name: 'In shop’s repository' })
    expect(within(shop).getByText(/^The skills shop keeps in/).textContent).toBe('The skills shop keeps in .claude/skills or .agents/skills. Its runs get them, unless a profile or a session leaves one out; OpenAgent never changes them.')
  })
})

test('where an installed skill came from, in a few words', () => {
  expect(sourceSaid('https://github.com/brillout/skills/blob/main/skills/human-parsable/SKILL.md')).toBe('brillout/skills/skills/human-parsable')
  expect(sourceSaid('https://github.com/me/skills/tree/main/style')).toBe('me/skills/style')
  expect(sourceSaid('https://github.com/me/style')).toBe('me/style')
  expect(sourceSaid('https://github.com/me/style/blob/main/SKILL.md')).toBe('me/style')
})
