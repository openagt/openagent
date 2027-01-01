import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPlugins, defineModule, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import type { AppContext, UiPlugin } from '@openagt/ui/plugin'
import { createApp } from '@openagt/ui/testing'
import { memorySettings } from '@openagt/plugins/testing'
import { removeRepo, testRepo } from './testing.js'
import { schedulersLifecycle, type SchedulersDeps } from './lifecycle.js'
import { followPlugins } from './plugin-rows.js'
import { readState, switchedOnBy, updateState, withSwitchedOff, withSwitchedOn } from './state.js'

const project = (dir: string): ProjectRef => ({ id: dir.slice(1), name: dir.slice(1), dir })
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

async function eventually(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i++) await sleep(10)
  assert.ok(ok())
}

/** An app with the projects `listed` names, an automation on in those `on` names, and a scheduler that says what it was asked. */
function scheduling(on: string[], deps: Partial<SchedulersDeps> = {}) {
  const calls: string[] = []
  const logged: string[] = []
  const app = { listed: ['/a', '/b', '/c', '/d'], on, stop: new AbortController() }
  const context = { projects: async () => app.listed.map(project), get signal() { return app.stop.signal } } as unknown as AppContext
  const lifecycle = schedulersLifecycle({
    start: async repo => void calls.push(`start ${repo}`),
    stop: async (repo, _settings, opts) => void calls.push(`stop ${repo}${opts.unlessKeepAlive ? ' unless kept alive' : ''}`),
    isOn: async repo => app.on.includes(repo),
    died: async () => false,
    follow: async () => [],
    sweep: async () => {},
    log: line => void logged.push(line),
    everyMs: 20,
    ...deps,
  })
  return { app, context, lifecycle, calls, logged }
}

test("a project with no scheduler has its sessions swept at each look, as a scheduler's every tick does; one that cannot be swept is told, and no look waits for it", async () => {
  const swept: string[] = []
  const { app, context, lifecycle, logged } = scheduling(['/a', '/b'], {
    sweep: async repo => {
      swept.push(repo)
      if (repo === '/c') throw new Error('no such folder')
    },
  })
  await lifecycle.started!(context)
  await eventually(() => swept.length >= 4)
  app.stop.abort()
  assert.deepEqual(swept.slice(0, 4), ['/c', '/d', '/c', '/d'])
  assert.equal(logged[0], '[scheduler] could not sweep the sessions of /c: no such folder')
})

test('the scheduler runs in each project an automation is on in for as long as OpenAgent runs: switched on there, it starts within a look; its last one switched off, it stops, kept alive or not; as OpenAgent stops, it stops unless kept alive', async () => {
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

test('a scheduler whose process was killed is started again within a look, and one that runs is left alone', async () => {
  const dead = new Set<string>()
  const { app, context, lifecycle, calls } = scheduling(['/a', '/b'], { died: async repo => dead.delete(repo) })
  await lifecycle.started!(context)
  assert.deepEqual(calls, ['start /a', 'start /b'])
  dead.add('/b')
  await eventually(() => calls.length > 2)
  await sleep(60)
  app.stop.abort()
  assert.deepEqual(calls.slice(2), ['start /b'])
})

test('a project added has its scheduler started where an automation is on, once; a removed one stops it unless kept alive; only a scheduler this OpenAgent started is stopped', async () => {
  const { app, context, lifecycle, calls } = scheduling([])
  await lifecycle.started!(context)
  await lifecycle.projectAdded!(project('/a'), context)
  assert.deepEqual(calls, [], 'no automation is on in it')
  app.on = ['/a']
  await lifecycle.projectAdded!(project('/a'), context)
  await lifecycle.projectAdded!(project('/a'), context)
  assert.deepEqual(calls, ['start /a'])
  await lifecycle.projectRemoved!(project('/a'), context, { files: false })
  assert.deepEqual(calls, ['start /a', 'stop /a unless kept alive'])
  app.listed = ['/b']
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
  await eventually(() => logged.includes('[scheduler] could not read where an automation is on: the settings cannot be read'))
  assert.deepEqual(calls, ['start /b', 'start /a'], 'nothing stopped for it')
  app.stop.abort()
  await lifecycle.stopping!({ pause: false }, context)
})

test("a plugin switched on that an automation comes and goes with has the scheduler started at once, in the project, or in every one", async () => {
  const { app, context, lifecycle, calls } = scheduling([], { follow: async one => (one.dir === '/b' ? [] : [{ automation: 'reply', plugin: 'github-auto-reply' }]) })
  app.listed = ['/a', '/b']
  await lifecycle.pluginSwitchedOn!('github-auto-reply', project('/a'), context)
  assert.deepEqual(calls, ['start /a'])
  // In every project: where the plugin has no automation, nothing is started.
  await lifecycle.pluginSwitchedOn!('github-auto-reply', undefined, context)
  assert.deepEqual(calls, ['start /a', 'start /a'])
  await lifecycle.pluginSwitchedOn!('another', undefined, context)
  assert.equal(calls.length, 2)
})

test('a project added after a plugin was switched on for every project has the automations of that plugin that come and go with it on, its others off; one of them someone switched off is on again at the next look, and goes off with its plugin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scheduler-added-'))
  try {
    const plugin = async (name: string, skills: Record<string, string>) => {
      for (const [skill, row] of Object.entries(skills)) {
        await mkdir(join(dir, skill))
        await writeFile(join(dir, skill, 'SKILL.md'), `---\nname: ${skill}\nschedule:\n${row}---\nDo the job.\n`)
      }
      return { module: { name, plugin: { scope: 'project' as const, label: name, about: name }, skills: { sessionSkills: () => Object.keys(skills).map(skill => ({ name: skill, dir: join(dir, skill) })) } } }
    }
    const started: string[] = []
    const lifecycle = schedulersLifecycle({ start: async repo => void started.push(repo), stop: async () => {} })
    const plugins = createPlugins([
      { module: defineModule<UiPlugin>({ name: 'scheduled-agents', ui: { lifecycle } }) },
      await plugin('github-auto-reply', { reply: '  every: 1d\n  with-plugin: true\n' }),
      await plugin('tickets', { triage: '  every: 1d\n' }),
      await plugin('logs', { report: '  every: 1d\n' }),
    ], { store: memoryStore() })
    const app = createApp(plugins)
    await app.switchPlugin('github-auto-reply', true)
    await app.switchPlugin('tickets', true)
    const added = project(join(dir, 'added'))
    await mkdir(added.dir)
    await app.lifecycle.added(added)
    const state = await readState(added.dir, plugins.settings)
    assert.deepEqual(Object.keys(state.switches ?? {}), ['reply'])
    assert.deepEqual(switchedOnBy(state, 'reply'), { plugin: 'github-auto-reply' })
    assert.ok(started.includes(added.dir))

    const follow = () => followPlugins(added, new Date(), { plugins, settings: plugins.settings })
    const switches = async () => Object.keys((await readState(added.dir, plugins.settings)).switches ?? {})
    await updateState(added.dir, plugins.settings, state => withSwitchedOn(withSwitchedOff(state, 'reply'), 'triage', new Date(), {}))
    assert.deepEqual(await follow(), [{ automation: 'reply', plugin: 'github-auto-reply' }])
    assert.deepEqual((await switches()).sort(), ['reply', 'triage'])
    // Off with its plugin; one a person switched on by itself stays as they left it, its plugin off or not.
    await app.switchPlugin('github-auto-reply', false)
    await app.switchPlugin('tickets', false)
    assert.deepEqual(await follow(), [])
    assert.deepEqual(await switches(), ['triage'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a scheduler the page started since the last look is stopped as OpenAgent stops', async () => {
  const { app, context, lifecycle, calls } = scheduling([], { everyMs: 60_000 })
  await lifecycle.started!(context)
  app.on = ['/a']
  app.stop.abort()
  await lifecycle.stopping!({ pause: false }, context)
  assert.deepEqual(calls, ['stop /a unless kept alive'])
})

test('a scheduler the page started since the last look is stopped as its project is removed from the list', async () => {
  const { app, context, lifecycle, calls } = scheduling([], { everyMs: 60_000 })
  await lifecycle.started!(context)
  app.on = ['/a']
  await lifecycle.projectRemoved!(project('/a'), context, { files: false })
  assert.deepEqual(calls, ['stop /a unless kept alive'])
})

test('a project removed from the list with its files: what the scheduler left goes, refused in words while it runs; without its files nothing goes', async () => {
  const repo = await testRepo()
  const folder = join(repo, '.scheduler')
  const ran = async (pid?: number): Promise<void> => {
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'state.json'), JSON.stringify({ on: true, keepAlive: false, ...(pid !== undefined ? { pid } : {}) }))
  }
  const stopped: string[] = []
  const lifecycle = schedulersLifecycle({ stop: async dir => void stopped.push(dir) })
  const context = { settings: memorySettings() } as unknown as AppContext
  try {
    await ran()
    assert.equal(await lifecycle.projectRemoved!(project(repo), context, { files: false }), undefined)
    await access(folder)
    // This test's own process is alive: a state naming it reads as a scheduler that runs.
    await ran(process.pid)
    await assert.rejects(async () => lifecycle.projectRemoved!(project(repo), context, { files: true }), { message: `the scheduler is running here (pid ${process.pid}): stop it first with npx @openagt/scheduled-agents@0.1 stop` })
    await ran()
    assert.deepEqual(await lifecycle.projectRemoved!(project(repo), context, { files: true }), { removed: ['.scheduler'], kept: [] })
    await assert.rejects(access(folder))
    assert.deepEqual(stopped, [], 'a scheduler this OpenAgent did not start is not stopped')
  } finally {
    await removeRepo(repo)
  }
})
