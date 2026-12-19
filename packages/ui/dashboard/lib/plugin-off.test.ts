import { expect, test } from 'vitest'
import { pluginOffAt } from './plugin-off.js'

const row = (name: string, label: string, on: boolean) => ({ name, label, about: '', on })
const PLUGINS = {
  projects: [
    { ...row('queue', 'Queue', false), differs: ['app'] },
    { ...row('scheduled-agents', 'Automations', true), differs: ['app'] },
  ],
  computer: [row('safe', 'Safe', false), row('discover', 'Discover', true)],
}

test("a plugin that is off is found by its page's address, its name or its label, in every project or in the one asked for", () => {
  expect(pluginOffAt(PLUGINS, 'queue', null)).toEqual({ label: 'Queue' })
  expect(pluginOffAt(PLUGINS, 'queue', 'site')).toEqual({ label: 'Queue', projectId: 'site' })
  expect(pluginOffAt(PLUGINS, 'queue', 'app')).toBeUndefined()
  expect(pluginOffAt(PLUGINS, 'automations', null)).toBeUndefined()
  expect(pluginOffAt(PLUGINS, 'automations', 'app')).toEqual({ label: 'Automations', projectId: 'app' })
})

test('one kept per computer has the one switch, whatever the project; a word no plugin has finds none', () => {
  expect(pluginOffAt(PLUGINS, 'safe', 'app')).toEqual({ label: 'Safe' })
  expect(pluginOffAt(PLUGINS, 'discover', null)).toBeUndefined()
  expect(pluginOffAt(PLUGINS, 'nothing', null)).toBeUndefined()
})
