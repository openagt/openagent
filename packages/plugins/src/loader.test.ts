import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Store } from '@openagt/local-data'
import { createPlugins, DISTRIBUTION_ENV, loadDistribution, loadHandedDown, type DistributionEntry, type PluginError, type RunPlugins } from './loader.js'
import { defineModule, type ModuleDefinition } from './module.js'
import type { ProjectRef } from './project-ref.js'
import { memoryStore } from '@openagt/local-data/testing'

// The loader: a distribution checked, and its modules, a plugin only where it is on.

const P1: ProjectRef = { id: 'p1', name: 'One', dir: '/projects/one' }
const P2: ProjectRef = { id: 'p2', name: 'Two', dir: '/projects/two' }

function hooksOf(entries: DistributionEntry[], errors: PluginError[] = []) {
  return createPlugins(entries, { store: memoryStore(), onError: error => errors.push(error) })
}

/** The functions a package takes from the modules, as it says them: `sessions`' `SessionPlugin`, for example. */
interface BoardPlugin {
  board: { card?(title: string): string }
}

const messages = (errors: PluginError[]): string[] => errors.map(error => `${error.module} ${error.call}: ${(error.error as Error).message}`)

test('a distribution that is wrong is refused, saying what is wrong', () => {
  const refused = (entries: DistributionEntry[], said: RegExp) => assert.throws(() => createPlugins(entries), said)
  refused([{ module: defineModule({ name: 'Git' }) }], /"Git" is no module name/)
  refused([{ module: defineModule({ name: 'github' }) }, { module: defineModule({ name: 'github' }) }], /Two modules are named github/)
  refused([{ module: defineModule({ name: 'github' }), on: true }], /github is a core module, always on/)
  refused([{ module: { name: 'notifications-command', plugin: { scope: 'machine' } } as unknown as ModuleDefinition }], /notifications-command keeps its Enabled row nowhere/)
})

test("a package calls the functions the modules on give it, in the distribution's order; a plugin that is off, and a module that gives it none, are not called (#3220)", async () => {
  const plugins = hooksOf([
    { module: defineModule<BoardPlugin>({ name: 'github', board: { card: title => `github: ${title}` } }) },
    { module: defineModule({ name: 'skills' }) },
    { module: defineModule<BoardPlugin>({ name: 'ask', plugin: { scope: 'project' }, board: { card: title => `ask: ${title}` } }), on: true },
    { module: defineModule<BoardPlugin>({ name: 'tickets', plugin: { scope: 'project' }, board: { card: title => `tickets: ${title}` } }) },
  ])
  const cards = (await plugins.on<BoardPlugin>()).flatMap(module => module.board?.card?.('Ship it') ?? [])
  assert.deepEqual(cards, ['github: Ship it', 'ask: Ship it'])
})

test('a key or a function no package takes is a type error, also where the module names no type', () => {
  // @ts-expect-error a misspelled function
  defineModule<BoardPlugin>({ name: 'tickets', board: { crad: () => '' } })
  // @ts-expect-error a misspelled key
  defineModule<BoardPlugin>({ name: 'tickets', baord: { card: () => '' } })
  // @ts-expect-error the type is not named
  defineModule({ name: 'tickets', board: { card: () => '' } })
})

test('a package that calls what a module gives it says what threw', () => {
  const errors: PluginError[] = []
  hooksOf([], errors).report('tickets', 'board.card', new Error('the disk is full'))
  assert.deepEqual(messages(errors), ['tickets board.card: the disk is full'])
})

test('a plugin is off until its Enabled row is on, in the scope it keeps the row; a core module is always on', async () => {
  const plugins = hooksOf([
    { module: defineModule({ name: 'tickets', plugin: { scope: 'project' } }) },
    { module: defineModule({ name: 'queue', plugin: { scope: 'project' } }), on: true },
    { module: defineModule({ name: 'notifications-command', plugin: { scope: 'computer' } }) },
    { module: defineModule({ name: 'ask', plugin: { scope: 'computer' } }), on: true },
    { module: defineModule({ name: 'github' }) },
  ])
  assert.equal(await plugins.enabled('github'), true)
  assert.equal(await plugins.enabled('ask'), true, 'the distribution starts ask on')
  assert.equal(await plugins.enabled('notifications-command'), false)
  assert.equal(await plugins.enabled('tickets', P1), false)
  await plugins.setEnabled('tickets', true, P1)
  await plugins.setEnabled('queue', false, P1)
  await plugins.setEnabled('notifications-command', true)
  await plugins.setEnabled('ask', false)
  assert.equal(await plugins.enabled('tickets', P1), true)
  assert.equal(await plugins.enabled('tickets', P2), false, 'each project has its own row')
  assert.equal(await plugins.enabled('queue', P1), false)
  assert.equal(await plugins.enabled('queue', P2), true)
  assert.equal(await plugins.enabled('tickets'), false, 'a plugin kept per project, where no project is named, is as every project has it: as the distribution starts it, off')
  assert.equal(await plugins.enabled('queue'), true, 'or on')
  assert.equal(await plugins.enabled('notifications-command'), true)
  assert.equal(await plugins.enabled('ask'), false)
  assert.equal(await plugins.enabled('nothing'), false)
  await assert.rejects(plugins.setEnabled('github', false), /github is a core module, always on/)
  await assert.rejects(plugins.setEnabled('nothing', true), /No module is named nothing/)
})

test('a plugin kept per project is switched for every project, and a project switched there keeps its own until it follows again', async () => {
  const plugins = hooksOf([{ module: defineModule({ name: 'tickets', plugin: { scope: 'project' } }) }])
  const on = async (): Promise<boolean[]> => [await plugins.enabled('tickets'), await plugins.enabled('tickets', P1), await plugins.enabled('tickets', P2)]
  await plugins.setEnabled('tickets', true)
  assert.deepEqual(await on(), [true, true, true], 'every project, and a session with no project')
  await plugins.setEnabled('tickets', false, P1)
  assert.deepEqual(await on(), [true, false, true], 'off in one')
  await plugins.setEnabled('tickets', false)
  await plugins.setEnabled('tickets', true, P2)
  assert.deepEqual(await on(), [false, false, true])
  await plugins.setEnabled('tickets', true)
  assert.deepEqual(await on(), [true, false, true], 'its own stays')
  await plugins.setEnabled('tickets', true, P1)
  await plugins.setEnabled('tickets', false)
  assert.deepEqual(await on(), [false, false, true], 'switched to what every project has, it follows again; one that came to say the same is still its own')
})

test("a question of every module's rows reads each scope's settings once", async () => {
  const store = memoryStore()
  const reads: string[] = []
  const counting: Store = { ...store, read: (scope, path) => (reads.push(`${scope.kind} ${path}`), store.read(scope, path)) }
  const plugins = createPlugins(
    [
      { module: defineModule({ name: 'tickets', plugin: { scope: 'project' } }), on: true },
      { module: defineModule({ name: 'queue', plugin: { scope: 'project' } }), on: true },
      { module: defineModule({ name: 'browser', plugin: { scope: 'project' } }) },
      { module: defineModule({ name: 'notifications-command', plugin: { scope: 'computer' } }), on: true },
      { module: defineModule({ name: 'discord', plugin: { scope: 'person' } }), on: true },
    ],
    { store: counting, onError: () => {} },
  )
  assert.deepEqual((await plugins.on(P1)).map(module => module.name), ['tickets', 'queue', 'notifications-command', 'discord'])
  assert.deepEqual(reads.sort(), ['computer settings.json', 'person settings.json', 'project settings.json'])
})

test('a run goes without the plugins its options name; a core module named there stays on', async () => {
  const plugins = hooksOf([{ module: defineModule({ name: 'github' }) }, { module: defineModule({ name: 'browser', plugin: { scope: 'project' } }) }])
  await plugins.setEnabled('browser', true, P1)
  const names = async (project: ProjectRef, options: RunPlugins) => (await plugins.on(project, options)).map(module => module.name)
  assert.deepEqual(await names(P1, {}), ['github', 'browser'])
  assert.deepEqual(await names(P1, { plugins: { without: ['browser', 'github'] } }), ['github'])
  assert.deepEqual(await names(P2, {}), ['github'], 'the browser is off in p2')
})

test("a leg goes with the plugins its options name, switched off where it runs: their functions; one it goes without stays off (#2770)", async () => {
  const plugins = hooksOf([
    {
      module: defineModule({
        name: 'replies',
        plugin: { scope: 'project' },
      }),
    },
  ])
  const off = { project: P1, options: {} }
  const going = { project: P1, options: { plugins: { with: ['replies'] } } }
  const names = async (options: RunPlugins) => (await plugins.on(P1, options)).map(module => module.name)
  assert.deepEqual(await names(off.options), [], 'off in p1')
  assert.deepEqual(await names(going.options), ['replies'])
  assert.deepEqual(await names({ plugins: { with: ['replies'], without: ['replies'] } }), [])
})

test("a distribution is loaded from its packages' ./module entries, through the import it passes", async () => {
  const packages: Record<string, unknown> = {
    '@openagt/github/module': { default: defineModule({ name: 'github' }) },
    '@openagt/tickets/module': { default: defineModule({ name: 'tickets', plugin: { scope: 'project' } }) },
  }
  const load = async (specifier: string): Promise<unknown> => {
    if (!(specifier in packages)) throw new Error(`Cannot find ${specifier}`)
    return packages[specifier]
  }
  const plugins = await loadDistribution([{ package: '@openagt/github' }, { package: '@openagt/tickets', on: true }], load, { store: memoryStore() })
  assert.deepEqual(
    plugins.modules.map(module => module.name),
    ['github', 'tickets'],
  )
  assert.equal(await plugins.enabled('tickets', P1), true)
  assert.equal(plugins.ofPackage('@openagt/tickets')?.name, 'tickets', 'a package is known by the module it is')
  assert.equal(plugins.ofPackage('@openagt/ui-pane-files'), undefined)
  assert.equal(plugins.packageOf('tickets'), '@openagt/tickets')
  await assert.rejects(loadDistribution([{ package: '@openagt/nothing' }], load), /Cannot find @openagt\/nothing\/module/)
  await assert.rejects(loadDistribution([{ package: '@openagt/bare' }], async () => ({ default: 42 })), /@openagt\/bare\/module default-exports no module/)
})

test("a distribution handed down is loaded from its file, each package resolved from the file's own place, a package with no Node part skipped, and a module it lists as it is", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plugins-distribution-'))
  try {
    const thing = join(dir, 'node_modules', '@openagt', 'thing')
    await mkdir(thing, { recursive: true })
    await writeFile(join(thing, 'package.json'), JSON.stringify({ name: '@openagt/thing', type: 'module', exports: { './module': './module.js' } }))
    await writeFile(join(thing, 'module.js'), "export default { name: 'thing' }\n")
    // A package with a UI part alone, and one with a skill's text alone: no Node part to load.
    const pane = join(dir, 'node_modules', '@openagt', 'pane')
    await mkdir(pane, { recursive: true })
    await writeFile(join(pane, 'package.json'), JSON.stringify({ name: '@openagt/pane', type: 'module', exports: { './dashboard': './dashboard.js', './package.json': './package.json' } }))
    const skill = join(dir, 'node_modules', '@openagt', 'skill')
    await mkdir(skill, { recursive: true })
    await writeFile(join(skill, 'package.json'), JSON.stringify({ name: '@openagt/skill' }))
    const file = join(dir, 'distribution.mjs')
    await writeFile(file, "export default [{ package: '@openagt/thing' }, { package: '@openagt/pane' }, { package: '@openagt/skill' }, { module: { name: 'fake-runs' } }]\n")
    assert.deepEqual((await loadHandedDown({ [DISTRIBUTION_ENV]: file }))?.modules.map(module => module.name), ['thing', 'fake-runs'])
    assert.equal(await loadHandedDown({}), undefined, 'none handed down')
    const wrong = join(dir, 'wrong.mjs')
    await writeFile(wrong, 'export default 42\n')
    await assert.rejects(loadHandedDown({ [DISTRIBUTION_ENV]: wrong }), /wrong\.mjs default-exports no distribution/)
    const missing = join(dir, 'missing.mjs')
    await writeFile(missing, "export default [{ package: '@openagt/missing' }]\n")
    await assert.rejects(loadHandedDown({ [DISTRIBUTION_ENV]: missing }), /@openagt\/missing, which the distribution .*missing\.mjs lists, is not installed beside it/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('where the settings cannot be read, a plugin is off, and why is told', async () => {
  const errors: PluginError[] = []
  const plugins = createPlugins([{ module: defineModule({ name: 'notifications-command', plugin: { scope: 'computer' } }), on: true }], { store: { ...memoryStore(), read: () => Promise.reject(new Error('EACCES')) }, onError: error => errors.push(error) })
  assert.equal(await plugins.enabled('notifications-command'), false)
  assert.deepEqual(messages(errors), ['notifications-command enabled: EACCES'])
})
