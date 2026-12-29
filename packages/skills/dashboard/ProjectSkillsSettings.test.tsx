import { afterEach, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { forgetRemembered, type ModuleCallResult } from '@openagt/ui/module'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import type { ProjectInstalledSkill } from '../src/installed.js'
import { ProjectSkillsSettings } from './ProjectSkillsSettings.js'

// A project's own Skills tab (#3062), its server part's answers as a test gives them: the skills
// installed on the computer as the project has them, which a switch changes, and the project's own.

const skill = (name: string, on: boolean, everywhere = on): ProjectInstalledSkill => ({ name, description: `What ${name} does.`, on, everywhere, at: new Date().toISOString() })

function render(given: { installed: ProjectInstalledSkill[]; own?: string[]; refused?: string }) {
  let { installed } = given
  const call = vi.fn(async (_projectId: string, name: string, input: object): Promise<ModuleCallResult> => {
    if (name === 'projectInstalled') return { ok: true, output: { skills: installed } }
    if (name === 'projectSkills') return given.own ? { ok: true, output: { names: given.own } } : { ok: false, error: 'its own skills cannot be read' }
    if (name !== 'switchSkill') return { ok: false, error: `no ${name} here` }
    if (given.refused !== undefined) return { ok: true, output: { ok: false, error: given.refused } }
    const { name: switched, on } = input as { name: string; on: boolean }
    installed = installed.map(one => (one.name === switched ? { ...one, on } : one))
    return { ok: true, output: { ok: true } }
  })
  const host = fakeHost('@openagt/skills', { call })
  renderWithHost(<ProjectSkillsSettings projects={[{ id: 'p1', name: 'shop' }]} />, host)
  return { call, host }
}

const stands = () => screen.getAllByRole('switch').map(one => `${one.getAttribute('aria-label')} ${one.getAttribute('aria-checked')}`)

afterEach(() => {
  cleanup()
  forgetRemembered()
})

test("each installed skill as the project has it; a switch is the project's alone, says that it differs, and Reset has it follow every project again", async () => {
  const { call } = render({ installed: [skill('style', true), skill('notes', false)] })
  fireEvent.click(await screen.findByRole('switch', { name: 'notes' }))
  await waitFor(() => expect(call).toHaveBeenCalledWith('p1', 'switchSkill', { name: 'notes', on: true }))
  expect(await screen.findByText('Off in every project, on here')).toBeTruthy()
  expect(await screen.findByText('Saved')).toBeTruthy()
  expect(stands()).toEqual(['style true', 'notes true'])
  fireEvent.click(screen.getByRole('button', { name: 'Reset notes' }))
  await waitFor(() => expect(call).toHaveBeenLastCalledWith('p1', 'projectSkills', {}))
  expect(call).toHaveBeenCalledWith('p1', 'switchSkill', { name: 'notes', on: false })
  await waitFor(() => expect(screen.queryByText('Off in every project, on here')).toBeNull())
  expect(stands()).toEqual(['style true', 'notes false'])
  expect(await screen.findByText('Saved')).toBeTruthy()
})

test("a skill the project's repository has its own of says so: its runs get that one", async () => {
  render({ installed: [skill('style', true), skill('notes', false)], own: ['notes', 'deploy'] })
  expect(await screen.findByText('shop uses its own copy, whatever this switch says')).toBeTruthy()
  expect(stands()).toEqual(['style true', 'notes false'])
})

test('a refused switch says why', async () => {
  render({ installed: [skill('notes', false)], refused: 'No skill named notes is installed.' })
  fireEvent.click(await screen.findByRole('switch', { name: 'notes' }))
  expect(await screen.findByText('No skill named notes is installed.')).toBeTruthy()
})

test('with none installed, it says where to add one', async () => {
  const { host } = render({ installed: [] })
  const links = await screen.findAllByRole('link', { name: 'Settings › Skills' })
  expect((await screen.findByText(/No skill is installed yet/)).textContent).toBe('No skill is installed yet. Add one in Settings › Skills.')
  expect(links[0]!.getAttribute('href')).toBe('/settings/skills')
  fireEvent.click(links[0]!)
  expect(host.openSettings).toHaveBeenCalledWith('skills')
})
