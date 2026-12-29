import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, defineModule, type DistributionEntry, type PluginError, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { fakeSessions, runSummary } from '@openagt/sessions/testing'
import { createApp } from './app.js'
import type { AppContext, AppLifecycle, UiPlugin } from './plugin.js'

// The app: what the modules give ui called in the distribution's order, a plugin's only where it is
// on, and one that throws told and gone past.

const P1: ProjectRef = { id: 'p1', name: 'One', dir: '/projects/one' }
const P2: ProjectRef = { id: 'p2', name: 'Two', dir: '/projects/two' }

function appOf(entries: DistributionEntry[], errors: PluginError[] = []) {
  return createApp(createPlugins(entries, { store: memoryStore(), onError: error => errors.push(error) }), { projects: async () => [P1, P2] })
}

const messages = (errors: PluginError[]): string[] => errors.map(error => `${error.module} ${error.call}: ${(error.error as Error).message}`)

test("a route at a path that is none, and a command that is no word, are refused, saying so", () => {
  const refused = (ui: UiPlugin['ui'], said: RegExp) => assert.throws(() => appOf([{ module: defineModule<UiPlugin>({ name: 'acme', ui }) }]), said)
  refused({ routes: [{ path: '/bridge', handle: () => {} }] }, /acme's route "\/bridge" is no route's path/)
  refused({ routes: [{ path: '/_bridge/start', handle: () => {} }] }, /acme's route "\/_bridge\/start" is no route's path/)
  refused({ commands: [{ name: '--vm', about: 'The VM.', run: async () => 0 }] }, /acme's command "--vm" is no word of the openagent command/)
})

test('a run goes without the plugins its options name: nothing they say needs the person', async () => {
  const app = appOf([{ module: defineModule<UiPlugin>({ name: 'browser', plugin: { scope: 'project' }, ui: { attention: () => [{ kind: 'setup', scope: 'project', words: 'Chrome is missing' }] } }) }])
  await app.switchPlugin('browser', true, P1)
  assert.deepEqual(await app.attention({ project: P1, options: {} }), { items: [{ kind: 'setup', scope: 'project', words: 'Chrome is missing', module: 'browser' }], whole: true })
  assert.deepEqual(await app.attention({ project: P1, options: { plugins: { without: ['browser'] } } }), { items: [], whole: true })
  assert.deepEqual(await app.attention({ project: P2, options: {} }), { items: [], whole: true }, 'off in p2')
})

test('asked about this computer, a plugin kept per project is asked where it is on in a project, and handed the projects it is on in', async () => {
  const told: string[][] = []
  const app = appOf([
    {
      module: defineModule<UiPlugin>({
        name: 'tickets',
        plugin: { scope: 'project' },
        ui: {
          attention: async (_args, app) => {
            const projects = await app.projects()
            told.push(projects.map(project => project.id))
            return [{ kind: 'setup', scope: 'computer', words: 'Populate the tickets' }]
          },
        },
      }),
    },
  ])
  assert.deepEqual(await app.attention({}), { items: [], whole: true }, 'on in no project, nothing is asked')
  await app.switchPlugin('tickets', true, P2)
  assert.deepEqual(await app.attention({}), { items: [{ kind: 'setup', scope: 'computer', words: 'Populate the tickets', module: 'tickets' }], whole: true })
  assert.deepEqual(await app.attention({ options: { plugins: { without: ['tickets'] } } }), { items: [], whole: true }, 'nor where the options go without it')
  assert.deepEqual(told, [['p2']])
})

test('asked about this computer, a plugin kept per project that the distribution starts on is asked, as on in no project yet', async () => {
  const app = appOf([{ module: defineModule<UiPlugin>({ name: 'ask', plugin: { scope: 'project' }, ui: { attention: () => [{ kind: 'waiting', scope: 'run', run: 's1', words: 'Needs answer' }] } }), on: true }])
  assert.deepEqual(await app.attention({}), { items: [{ kind: 'waiting', scope: 'run', run: 's1', words: 'Needs answer', module: 'ask' }], whole: true })
})

test('a function that throws is told, and the others are still asked', async () => {
  const errors: PluginError[] = []
  const app = appOf(
    [
      {
        module: defineModule<UiPlugin>({
          name: 'broken',
          ui: {
            attention: async () => {
              throw new Error('no idea')
            },
          },
        }),
      },
      {
        module: defineModule<UiPlugin>({
          name: 'notifications-command',
          ui: {
            attention: () => [{ kind: 'waiting', scope: 'run', run: 'r1', words: 'Needs an answer', fix: { label: 'Answer', action: 'answer' } }],
          },
        }),
      },
    ],
    errors,
  )
  // The module that threw gave nothing, and says the read is not whole: its items are not known to be gone.
  assert.deepEqual(await app.attention({}), { items: [{ kind: 'waiting', scope: 'run', run: 'r1', words: 'Needs an answer', fix: { label: 'Answer', action: 'answer' }, module: 'notifications-command' }], whole: false })
  assert.deepEqual(messages(errors), ['broken ui.attention: no idea'])
})

test("the routes are the modules' on, a plugin's only while it is: a second route at a path is left out and told", async () => {
  const errors: PluginError[] = []
  const bridge = { path: '/_bridge', handle: () => {} }
  const copied = { path: '/_bridge', handle: () => {} }
  const copy = { path: '/_copy', handle: () => {} }
  const app = appOf(
    [
      { module: defineModule<UiPlugin>({ name: 'bridge-elsewhere', plugin: { scope: 'computer' }, ui: { routes: [bridge] } }) },
      { module: defineModule<UiPlugin>({ name: 'copycat', ui: { routes: [copied, copy] } }) },
    ],
    errors,
  )
  const paths = async () => (await app.routes()).map(route => route.path)
  assert.deepEqual(await paths(), ['/_bridge', '/_copy'])
  assert.deepEqual(messages(errors), [])
  await app.switchPlugin('bridge-elsewhere', true)
  assert.deepEqual(await paths(), ['/_bridge', '/_copy'])
  assert.deepEqual(messages(errors), ['copycat ui.routes: bridge-elsewhere gives a route at /_bridge already'])
})

test("the app's life: modules start where they are on, and stop the last first; a project added reaches the modules on in it, a removed one every module", async () => {
  const seen: string[] = []
  const errors: PluginError[] = []
  const lifecycle = (name: string): AppLifecycle => ({
    started: async (app: AppContext) => void seen.push(`${name} started in ${(await app.projects()).map(project => project.id).join(',') || 'none'}`),
    stopping: how => void seen.push(`${name} stopping${how.pause ? ' to pause' : ''}`),
    projectAdded: project => void seen.push(`${name} added ${project.id}`),
    projectRemoved: project => void seen.push(`${name} removed ${project.id}`),
  })
  const app = appOf(
    [
      { module: defineModule<UiPlugin>({ name: 'projects', ui: { lifecycle: lifecycle('projects') } }) },
      { module: defineModule<UiPlugin>({ name: 'github-auto-reply', plugin: { scope: 'project' }, ui: { lifecycle: lifecycle('auto-reply') } }) },
      { module: defineModule<UiPlugin>({ name: 'notifications-command', plugin: { scope: 'computer' }, ui: { lifecycle: lifecycle('notifications-command') } }) },
      {
        module: defineModule<UiPlugin>({
          name: 'scheduled-agents',
          plugin: { scope: 'computer' },
          ui: {
            lifecycle: {
              ...lifecycle('scheduler'),
              started: () => {
                throw new Error('no clock')
              },
            },
          },
        }),
        on: true,
      },
    ],
    errors,
  )
  await app.switchPlugin('github-auto-reply', true, P2)
  await app.started({ signal: new AbortController().signal, url: 'http://127.0.0.1:4200' })
  await app.lifecycle.added({ id: 'p3', name: 'Three', dir: '/projects/three' })
  await app.lifecycle.removed(P1, { files: false })
  await app.stopping({ pause: true })
  assert.deepEqual(seen, [
    'projects started in p1,p2',
    'auto-reply started in p2',
    'projects added p3',
    'scheduler added p3',
    'projects removed p1',
    'auto-reply removed p1',
    'notifications-command removed p1',
    'scheduler removed p1',
    'scheduler stopping to pause',
    'auto-reply stopping to pause',
    'projects stopping to pause',
  ])
  assert.deepEqual(messages(errors), ['scheduled-agents ui.lifecycle.started: no clock'])
})

test('once the app started, a plugin kept per person or per computer starts and stops with its switch, its signal aborted as it stops; one kept per project does not', async () => {
  const seen: string[] = []
  const signals: AbortSignal[] = []
  const lifecycle = (name: string): AppLifecycle => ({
    started: app => {
      signals.push(app.signal)
      seen.push(`${name} started at ${app.url}`)
    },
    stopping: () => void seen.push(`${name} stopping`),
  })
  const app = appOf([
    { module: defineModule<UiPlugin>({ name: 'projects', ui: { lifecycle: lifecycle('projects') } }) },
    { module: defineModule<UiPlugin>({ name: 'notifications-command', plugin: { scope: 'computer' }, ui: { lifecycle: lifecycle('notifications-command') } }) },
    { module: defineModule<UiPlugin>({ name: 'discord', plugin: { scope: 'person' }, ui: { lifecycle: lifecycle('discord') } }), on: true },
    { module: defineModule<UiPlugin>({ name: 'tickets', plugin: { scope: 'project' }, ui: { lifecycle: lifecycle('tickets') } }) },
  ])
  await app.switchPlugin('notifications-command', false)
  const running = new AbortController()
  await app.started({ signal: running.signal, url: 'http://127.0.0.1:4200' })
  await app.switchPlugin('notifications-command', true)
  await app.switchPlugin('notifications-command', true)
  await app.switchPlugin('tickets', true, P1)
  await app.switchPlugin('discord', false)
  assert.deepEqual(seen.splice(0), [
    'projects started at http://127.0.0.1:4200',
    'discord started at http://127.0.0.1:4200',
    'tickets started at http://127.0.0.1:4200',
    'notifications-command started at http://127.0.0.1:4200',
    'discord stopping',
  ])
  assert.deepEqual(signals.map(signal => signal.aborted), [false, true, false, false], "discord's signal is aborted: it was switched off")
  running.abort()
  await app.stopping()
  assert.deepEqual(seen, ['notifications-command stopping', 'tickets stopping', 'projects stopping'], 'the last started stops first')
  assert.deepEqual(signals.map(signal => signal.aborted), [true, true, true, true])
  await app.switchPlugin('notifications-command', false)
  await app.switchPlugin('notifications-command', true)
  assert.deepEqual(seen, ['notifications-command stopping', 'tickets stopping', 'projects stopping'], 'nothing starts once the app stopped')
})

test('a project removed with its files: each module answers what it removed and kept there, one that refuses is a line of what failed, and the others still clean up', async () => {
  const errors: PluginError[] = []
  const said: boolean[] = []
  const app = appOf(
    [
      { module: defineModule<UiPlugin>({ name: 'git-branches', ui: { lifecycle: { projectRemoved: (_project, _app, { files }) => (said.push(files), files ? { removed: ['.branches'], kept: [{ path: '.branches/agent-1', reason: 'uncommitted work' }] } : undefined) } } }) },
      {
        module: defineModule<UiPlugin>({
          name: 'sessions',
          ui: {
            lifecycle: {
              projectRemoved: () => {
                throw new Error('a run is still working here')
              },
            },
          },
        }),
      },
      { module: defineModule<UiPlugin>({ name: 'scheduled-agents', ui: { lifecycle: { projectRemoved: () => ({ removed: ['.scheduler'], kept: [] }) } } }) },
    ],
    errors,
  )
  assert.deepEqual(await app.lifecycle.removed(P1, { files: true }), {
    removed: ['.branches', '.scheduler'],
    kept: [{ path: '.branches/agent-1', reason: 'uncommitted work' }],
    failed: ['sessions: a run is still working here'],
  })
  assert.deepEqual(await app.lifecycle.removed(P1, { files: false }), { removed: ['.scheduler'], kept: [], failed: ['sessions: a run is still working here'] })
  assert.deepEqual(said, [true, false])
})

test("the folder the command was typed in: the first module that answers makes it a project, and the modules on in it are told when it was added just now", async () => {
  const added: string[] = []
  const app = appOf([
    { module: defineModule<UiPlugin>({ name: 'other', ui: { lifecycle: { folderGiven: async () => undefined, projectAdded: project => void added.push(`other ${project.id}`) } } }) },
    { module: defineModule<UiPlugin>({ name: 'projects', ui: { lifecycle: { folderGiven: async folder => ({ project: { ...P2, dir: folder }, added: folder === '/projects/two' }) } } }) },
  ])
  assert.deepEqual(await app.folderGiven('/projects/two'), { project: P2, added: true })
  assert.deepEqual(await app.folderGiven('/projects/two/src').then(given => given?.added), false)
  assert.deepEqual(added, ['other p2'])
})

test('a project may not go while a module refuses it: the first refusal is said, one that cannot tell refuses in its words, and with none refusing it may', async () => {
  const errors: PluginError[] = []
  const asked: string[] = []
  const refusing = (name: string, reason: (project: ProjectRef) => string | undefined): DistributionEntry => ({
    module: defineModule<UiPlugin>({ name, ui: { lifecycle: { refuseRemoval: project => (asked.push(name), reason(project)) } } }),
  })
  const quiet = appOf([refusing('free', () => undefined)])
  assert.equal(await quiet.lifecycle.refusal(P1), undefined)
  const busy = appOf([refusing('free', () => undefined), refusing('runs', project => `An agent is working in ${project.name}.`), refusing('later', () => 'not asked')])
  asked.length = 0
  assert.equal(await busy.lifecycle.refusal(P1), 'An agent is working in One.')
  assert.deepEqual(asked, ['free', 'runs'], 'the first refusal is the answer')
  const broken = appOf([refusing('runs', () => { throw new Error('the locks could not be read') })], errors)
  assert.equal(await broken.lifecycle.refusal(P1), 'runs could not tell whether the project may go: the locks could not be read')
  assert.deepEqual(errors.map(error => `${error.module} ${error.call}`), ['runs ui.lifecycle.refuseRemoval'])
})

test("a module's app lists the runs of a project, or of no project, as the sessions handed to the app list them; asked before any were handed over, it says so", async () => {
  const apps: AppContext[] = []
  const watching: DistributionEntry[] = [{ module: defineModule<UiPlugin>({ name: 'git-branches', ui: { attention: (_args, app) => (apps.push(app), []) } }) }]
  const runs = async (project?: { id: string; name?: string }) => [runSummary({ prompt: project ? `in ${project.name}` : 'none' })]
  const app = createApp(createPlugins(watching, { store: memoryStore() }))
  app.opened(fakeSessions({ list: runs }))
  await app.attention({ project: P1 })
  await appOf(watching).attention({ project: P1 })
  const [reading, not] = apps
  assert.deepEqual((await reading!.runs(P1)).map(run => run.prompt), ['in One'])
  assert.deepEqual((await reading!.runs()).map(run => run.prompt), ['none'])
  await assert.rejects(not!.runs(P1), /sessions were not handed to the app/)
})

test('a plugin switched on brings the plugins it needs on with it, where it is, and the modules on there are told it came on', async () => {
  const told: string[] = []
  const app = appOf([
    { module: defineModule<UiPlugin>({ name: 'scheduled-agents', plugin: { scope: 'project' }, ui: { lifecycle: { pluginSwitchedOn: (name, project) => void told.push(`${name} in ${project?.id ?? 'every project'}`) } } }) },
    { module: defineModule({ name: 'github-auto-reply', plugin: { scope: 'project', needs: ['scheduled-agents'] } }) },
  ])
  await app.switchPlugin('github-auto-reply', true, P1)
  assert.equal(await app.plugins.enabled('github-auto-reply', P1), true)
  assert.equal(await app.plugins.enabled('scheduled-agents', P1), true, 'one switch is enough: what it works through came on with it')
  assert.equal(await app.plugins.enabled('scheduled-agents', P2), false, 'where it is alone')
  assert.deepEqual(told, ['github-auto-reply in p1'])
  // Switched off, what it needed stays as it is: other plugins may need it too.
  await app.switchPlugin('github-auto-reply', false, P1)
  assert.equal(await app.plugins.enabled('scheduled-agents', P1), true)
})

test('a project added tells the modules on in it of each plugin on there, as its switch does, after the project itself; a plugin that is off is not told of', async () => {
  const told: string[] = []
  const P3: ProjectRef = { id: 'p3', name: 'Three', dir: '/projects/three' }
  const app = appOf([
    {
      module: defineModule<UiPlugin>({
        name: 'scheduled-agents',
        plugin: { scope: 'project' },
        ui: { lifecycle: { projectAdded: project => void told.push(`added ${project.id}`), pluginSwitchedOn: (name, project) => void told.push(`${name} in ${project?.id ?? 'every project'}`) } },
      }),
    },
    { module: defineModule({ name: 'github-auto-reply', plugin: { scope: 'project', needs: ['scheduled-agents'] } }) },
    { module: defineModule({ name: 'tickets', plugin: { scope: 'project' } }) },
    { module: defineModule({ name: 'github' }) },
  ])
  await app.switchPlugin('github-auto-reply', true)
  await app.switchPlugin('tickets', true, P1)
  told.length = 0
  await app.lifecycle.added(P3)
  assert.deepEqual(told, ['added p3', 'github-auto-reply in p3'])
})
