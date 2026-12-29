import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPlugins, defineModule, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import type { AppContext, UiPlugin } from '@openagt/ui/plugin'
import { createApp } from '@openagt/ui/testing'
import { schedulersLifecycle, type SchedulersDeps } from './lifecycle.js'
import { picksSettings } from './picks.js'
import { readState, switchedOnBy } from './state.js'

const project = (dir: string): ProjectRef => ({ id: dir.slice(1), name: dir.slice(1), dir })
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

async function eventually(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i++) await sleep(10)
  assert.ok(ok())
}

/** An app whose plugin is on in the projects `on` names, and a scheduler that says what it was asked. */
function scheduling(on: string[], deps: Partial<SchedulersDeps> = {}) {
  const calls: string[] = []
  const logged: string[] = []
  const app = { on, stop: new AbortController() }
  const context = { projects: async () => app.on.map(project), get signal() { return app.stop.signal } } as unknown as AppContext
  const lifecycle = schedulersLifecycle({
    start: async repo => void calls.push(`start ${repo}`),
    stop: async (repo, opts) => void calls.push(`stop ${repo}${opts.unlessKeepAlive ? ' unless kept alive' : ''}`),
    log: line => void logged.push(line),
    everyMs: 20,
    ...deps,
  })
  return { app, context, lifecycle, calls, logged }
}

test('the scheduler runs in each project the plugin is on in for as long as OpenAgent runs: switched on there, it starts within a look; switched off, it stops, kept alive or not; as OpenAgent stops, it stops unless kept alive', async () => {
  const { app, context, lifecycle, calls } = scheduling(['/a', '/b'])
  await lifecycle.started!(context)
  assert.deepEqual(calls, ['start /a', 'start /b'], 'started as OpenAgent starts')
  app.on = ['/b', '/c']
  await eventually(() => calls.length === 4)
  assert.deepEqual(calls.slice(2), ['start /c', 'stop /a'])
  // Looked at again with nothing changed: nothing is asked again.
  await sleep(60)
  assert.equal(calls.length, 4)
  app.stop.abort()
  await lifecycle.stopping!({ pause: false }, context)
  assert.deepEqual(calls.slice(4), ['stop /b unless kept alive', 'stop /c unless kept alive'])
  // No look once OpenAgent stopped.
  app.on = ['/d']
  await sleep(60)
  assert.equal(calls.length, 6)
})

test('a project added has its scheduler started where the plugin is on, once; a removed one stops it unless kept alive; only a scheduler this OpenAgent started is stopped', async () => {
  const { app, context, lifecycle, calls } = scheduling([])
  await lifecycle.started!(context)
  // Told by the loader for the modules on in it alone.
  await lifecycle.projectAdded!(project('/a'), context)
  await lifecycle.projectAdded!(project('/a'), context)
  assert.deepEqual(calls, ['start /a'])
  await lifecycle.projectRemoved!(project('/a'), context, { files: false })
  assert.deepEqual(calls, ['start /a', 'stop /a unless kept alive'])
  // Told for every module, on or not: nothing was started there, so nothing is written in its folder.
  await lifecycle.projectRemoved!(project('/b'), context, { files: false })
  assert.deepEqual(calls, ['start /a', 'stop /a unless kept alive'])
  app.stop.abort()
  await lifecycle.stopping!({ pause: false }, context)
  assert.equal(calls.length, 2)
})

test('a start that fails is told, the other projects start, and it is tried again at the next look; a list that cannot be read is told and stops nothing', async () => {
  let fails = true
  const { app, context, lifecycle, calls, logged } = scheduling(['/a', '/b'], {
    start: async repo => {
      if (repo === '/a' && fails) throw new Error('the state file cannot be written')
      calls.push(`start ${repo}`)
    },
  })
  await lifecycle.started!(context)
  assert.deepEqual(calls, ['start /b'])
  assert.deepEqual(logged, ['[scheduler] could not start the scheduler of /a: the state file cannot be written'])
  fails = false
  await eventually(() => calls.includes('start /a'))
  context.projects = async () => {
    throw new Error('the settings cannot be read')
  }
  await eventually(() => logged.includes('[scheduler] could not read where the plugin is on: the settings cannot be read'))
  assert.deepEqual(calls, ['start /b', 'start /a'], 'nothing stopped for it')
  app.stop.abort()
  await lifecycle.stopping!({ pause: false }, context)
})

test("a plugin switched on whose skills have scheduled rows has them switched on, and the scheduler started at once, in the project, or in every one the plugin is on in", async () => {
  const switched: string[] = []
  const { context, lifecycle, calls } = scheduling(['/a', '/b'], {
    switchOnRows: async (one, plugin) => {
      if (plugin !== 'github-auto-reply' || one.dir === '/b') return []
      switched.push(`${plugin} ${one.dir}`)
      return ['reply']
    },
  })
  await lifecycle.pluginSwitchedOn!('github-auto-reply', project('/a'), context)
  assert.deepEqual(switched, ['github-auto-reply /a'])
  assert.deepEqual(calls, ['start /a'])
  // In every project: where the plugin has no row, nothing is started.
  await lifecycle.pluginSwitchedOn!('github-auto-reply', undefined, context)
  assert.deepEqual(calls, ['start /a', 'start /a'])
  await lifecycle.pluginSwitchedOn!('another', undefined, context)
  assert.equal(calls.length, 2)
})

test('a project added after a plugin was switched on for every project has the automations of that plugin on, but one that starts off, and none of a plugin that is off', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scheduler-added-'))
  const { of } = picksSettings
  try {
    const plugin = async (name: string, skills: Record<string, string>) => {
      for (const [skill, row] of Object.entries(skills)) {
        await mkdir(join(dir, skill))
        await writeFile(join(dir, skill, 'SKILL.md'), `---\nname: ${skill}\nschedule:\n${row}---\nDo the job.\n`)
      }
      return { module: { name, plugin: { scope: 'project' as const, label: name, about: name }, skills: { runSkills: () => Object.keys(skills).map(skill => ({ name: skill, dir: join(dir, skill) })) } } }
    }
    const started: string[] = []
    const lifecycle = schedulersLifecycle({ start: async repo => void started.push(repo), stop: async () => {} })
    const plugins = createPlugins([
      { module: defineModule<UiPlugin>({ name: 'scheduled-agents', plugin: { scope: 'project', label: 'Automations', about: 'Automations' }, ui: { lifecycle } }) },
      await plugin('github-auto-reply', { reply: '  every: 1d\n' }),
      await plugin('tickets', { triage: '  every: 1d\n', 'work-queue': '  every: 1d\n  starts-off: true\n' }),
      await plugin('logs', { report: '  every: 1d\n' }),
    ], { store: memoryStore() })
    picksSettings.of = async () => plugins.settings
    const app = createApp(plugins)
    await app.switchPlugin('scheduled-agents', true)
    await app.switchPlugin('github-auto-reply', true)
    await app.switchPlugin('tickets', true)
    const added = project(join(dir, 'added'))
    await mkdir(added.dir)
    await app.lifecycle.added(added)
    const state = await readState(added.dir)
    assert.deepEqual(Object.keys(state.switches ?? {}), ['reply', 'triage'])
    assert.deepEqual(switchedOnBy(state, 'reply'), { plugin: 'github-auto-reply' })
    assert.ok(started.includes(added.dir))
  } finally {
    picksSettings.of = of
    await rm(dir, { recursive: true, force: true })
  }
})
