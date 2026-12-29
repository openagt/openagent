import { expect, test, vi } from 'vitest'
import type { ModuleCallResult } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import skills from './index.js'

test("the module adds Settings › Skills, among the person's and this computer's entries, after Plugins; a project's own Skills tab, after its Plugins (#3062); and the gear's Skills line, after the profile's", () => {
  const views = skills.hooks['ui.view'] ?? []
  expect(views.map(view => `${view.place} ${view.id}`)).toEqual(['settings.section skills', 'settings.section skills', 'composer.control skills'])
  const [entry, tab, control] = views
  expect(entry).toMatchObject({ title: 'Skills', order: 46, person: true })
  expect(tab).toMatchObject({ title: 'Skills', order: 16 })
  expect(tab).not.toHaveProperty('person')
  expect(control?.place === 'composer.control' && [control.at, control.order]).toEqual(['setup', 20])
})

test("the message box's commands are the project's command skills, as its server part lists them", async () => {
  const [option] = skills.hooks['ui.option'] ?? []
  const listed = [{ name: 'plan', description: 'Plan a ticket' }, { name: 'ship', waiting: 'main' }]
  const call = vi.fn(async (): Promise<ModuleCallResult> => ({ ok: true, output: listed }))
  expect(option?.place).toBe('composer.menu')
  if (option?.place !== 'composer.menu') return
  expect(await option.list(fakeHost('@openagt/skills-ui', { call }), 'p1')).toEqual([
    { id: 'plan', label: '/plan', text: '/plan ', description: 'Plan a ticket' },
    { id: 'ship', label: '/ship', text: '/ship ', waiting: 'main' },
  ])
  expect(call).toHaveBeenCalledWith('p1', 'commands', {})
})
