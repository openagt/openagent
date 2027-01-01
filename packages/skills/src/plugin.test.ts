import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, type PluginError, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { skillsOf, type SessionSkills } from './plugin.js'

// The skills the modules give a session: a plugin's only where it is on, one of each name, and a
// module that throws passed over.

const P1: ProjectRef = { id: 'p1', name: 'One', dir: '/projects/one' }
const P2: ProjectRef = { id: 'p2', name: 'Two', dir: '/projects/two' }

const giving = (name: string, skills: SessionSkills, plugin = false) => ({ module: { name, ...(plugin ? { plugin: { scope: 'project' as const } } : {}), skills: { sessionSkills: skills } } })

test("a session gets the skills of every module with no switch, and those of the plugins on for it; a clean-up asks every module's", async () => {
  const plugins = createPlugins([giving('github', () => [{ name: 'github', dir: '/skills/github', command: 'github' }]), giving('browser', async () => [{ name: 'browser', dir: '/skills/browser' }], true)], { store: memoryStore() })
  await plugins.setEnabled('browser', true, P1)
  const names = async (...asked: Parameters<typeof skillsOf> extends [unknown, ...infer Rest] ? Rest : never) => (await skillsOf(plugins, ...asked)).map(skill => `${skill.module}: ${skill.name}`)
  assert.deepEqual(await names({ project: P1 }), ['github: github', 'browser: browser'])
  assert.deepEqual(await names({ project: P1, options: { plugins: { without: ['browser', 'github'] } } }), ['github: github'], 'a module with no switch is never left out')
  assert.deepEqual(await names({ project: P2 }), ['github: github'])
  assert.deepEqual(await names({ project: P2, options: { plugins: { with: ['browser'] } } }), ['github: github', 'browser: browser'], 'a session that goes with a plugin switched off')
  assert.deepEqual(await names({ project: P2 }, { every: true }), ['github: github', 'browser: browser'])
})

test('a second skill of one name is left out and told; a module that throws is told, and the others are still asked', async () => {
  const said: string[] = []
  const onError = ({ module, call, error }: PluginError) => void said.push(`${module} ${call}: ${(error as Error).message}`)
  const plugins = createPlugins(
    [
      giving('first', () => [{ name: 'shared', dir: '/a' }]),
      giving('broken', () => {
        throw new Error('no skills today')
      }),
      giving('copycat', () => [{ name: 'shared', dir: '/b' }, { name: 'own', dir: '/c' }]),
    ],
    { store: memoryStore(), onError },
  )
  assert.deepEqual(await skillsOf(plugins, {}), [{ name: 'shared', dir: '/a', module: 'first' }, { name: 'own', dir: '/c', module: 'copycat' }])
  assert.deepEqual(said, ['broken skills.sessionSkills: no skills today', 'copycat skills.sessionSkills: first gives a skill named shared already'])
})
