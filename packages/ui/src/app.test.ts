import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, defineModule, type DistributionEntry, type PluginError, type ProjectRef } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { createApp } from './app.js'
import { FRESH_WAIT_MS, forgetKept, keptRead } from './dashboard/kept-reads.js'
import type { AppContext, AppLifecycle, AttentionSession, UiPlugin } from './plugin.js'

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

test('where something works is what every module on says, each project once; one that throws is told, and says none', async () => {
  const errors: PluginError[] = []
  const working = (name: string, say: () => string[]) => ({ module: defineModule<UiPlugin>({ name, ui: { working: say } }) })
  const app = appOf([working('sessions', () => ['p1', 'p2']), working('broken', () => { throw new Error('no idea') }), working('deploys', () => ['p2'])], errors)
  assert.deepEqual(await app.working(), ['p1', 'p2'])
  assert.deepEqual(messages(errors), ['broken ui.working: no idea'])
})

test("a teammate's accounts are what every module says, on or off; removed, every module deletes them, and each that could not says why (#3467)", async () => {
  const errors: PluginError[] = []
  const did: string[] = []
  const keeps = (name: string, removed: (login: string) => void, on?: false) => ({ module: defineModule<UiPlugin>({ name, ui: { teammates: { accounts: login => [{ service: name, name: `${login}-bot` }], removed } } }), ...(on === false ? { on } : {}) })
  const app = appOf([keeps('github', login => void did.push(`github ${login}`)), keeps('broken', () => { throw new Error('the disk is full') }), keeps('sessions', login => void did.push(`sessions ${login}`))], errors)
  assert.deepEqual(await app.teammateAccounts('ana'), ['github', 'broken', 'sessions'].map(service => ({ service, name: 'ana-bot' })))
  assert.deepEqual(await app.teammateRemoved('ana'), ['the disk is full'])
  assert.deepEqual(did, ['github ana', 'sessions ana'])
  assert.deepEqual(messages(errors), ['broken ui.teammates.removed: the disk is full'])
  // One that cannot say them: nobody is asked to confirm a list that lacks some.
  const unread = appOf([{ module: defineModule<UiPlugin>({ name: 'github', ui: { teammates: { accounts: () => Promise.reject(new Error('unreadable')), removed: () => {} } } }) }])
  await assert.rejects(unread.teammateAccounts('ana'), /unreadable/)
})

test('what is known of the sessions is what every module on says; one that throws is told, and they are not read whole', async () => {
  const errors: PluginError[] = []
  const knows = (name: string, sessions: () => Promise<Map<string, AttentionSession>>) => ({ module: defineModule<UiPlugin>({ name, ui: { sessions } }) })
  const sessions = knows('sessions', async () => new Map([['r1', { working: true }]]))
  assert.deepEqual(await appOf([sessions]).sessions(P1), { sessions: new Map([['r1', { working: true }]]), whole: true })
  const app = appOf([sessions, knows('broken', async () => Promise.reject(new Error('no idea')))], errors)
  assert.deepEqual(await app.sessions(undefined), { sessions: new Map([['r1', { working: true }]]), whole: false })
  assert.deepEqual(messages(errors), ['broken ui.sessions: no idea'])
})

test('while someone follows the changes, the modules watch: each change said is told, and no answer read before it stands in; the last one gone, they stop', async () => {
  const errors: PluginError[] = []
  const did: string[] = []
  let said!: AppContext
  const watcher = defineModule<UiPlugin>({
    name: 'sessions',
    ui: { watching: context => ((said = context), did.push('watch'), { look: projectId => void did.push(`look ${projectId}`), stop: () => void did.push('stop') }) },
  })
  const broken = defineModule<UiPlugin>({ name: 'broken', ui: { watching: () => { throw new Error('no idea') } } })
  const app = appOf([{ module: watcher }, { module: broken }], errors)
  const settled = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 20))
  app.acted('p1')
  const told: string[] = []
  const stops = ['a', 'b'].map(page => app.follow(change => told.push(`${page} ${change.kind}`)))
  await settled()
  assert.deepEqual(did, ['watch'], 'once for every page, and nobody looks with none open')
  assert.deepEqual(messages(errors), ['broken ui.watching: no idea'])
  app.acted('p1')
  await settled()
  await keptRead('waiting', async () => 'open')
  said.changed({ kind: 'prs' })
  assert.deepEqual(told, ['a prs', 'b prs'])
  assert.equal(await keptRead('waiting', () => new Promise<string>(resolve => setTimeout(() => resolve('merged'), FRESH_WAIT_MS * 2))), 'merged')
  forgetKept()
  stops[0]!()
  stops[0]!()
  await settled()
  assert.deepEqual(did, ['watch', 'look p1'])
  stops[1]!()
  await settled()
  assert.deepEqual(did, ['watch', 'look p1', 'stop'])
})

test('a project was last active at the latest any module says; one that throws is told', async () => {
  const errors: PluginError[] = []
  const active = (name: string, at: () => Promise<string | undefined>) => ({ module: defineModule<UiPlugin>({ name, ui: { lastActive: at } }) })
  const app = appOf([active('sessions', async () => '2026-07-12T00:00:00.000Z'), active('none', async () => undefined), active('broken', async () => Promise.reject(new Error('no idea'))), active('deploys', async () => '2026-07-10T00:00:00.000Z')], errors)
  assert.equal(await app.lastActive(P1), '2026-07-12T00:00:00.000Z')
  assert.deepEqual(messages(errors), ['broken ui.lastActive: no idea'])
  assert.equal(await appOf([]).lastActive(P1), undefined)
})

test('a session goes without the plugins its options name: nothing they say needs the person', async () => {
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
  const app = appOf([{ module: defineModule<UiPlugin>({ name: 'ask', plugin: { scope: 'project' }, ui: { attention: () => [{ kind: 'waiting', scope: 'session', session: 's1', words: 'Needs answer' }] } }), on: true }])
  assert.deepEqual(await app.attention({}), { items: [{ kind: 'waiting', scope: 'session', session: 's1', words: 'Needs answer', module: 'ask' }], whole: true })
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
            attention: () => [{ kind: 'waiting', scope: 'session', session: 'r1', words: 'Needs an answer', fix: { label: 'Answer', action: 'answer' } }],
          },
        }),
      },
    ],
    errors,
  )
  // The module that threw gave nothing, and says the read is not whole: its items are not known to be gone.
  assert.deepEqual(await app.attention({}), { items: [{ kind: 'waiting', scope: 'session', session: 'r1', words: 'Needs an answer', fix: { label: 'Answer', action: 'answer' }, module: 'notifications-command' }], whole: false })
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
          name: 'automations',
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
  assert.deepEqual(messages(errors), ['automations ui.lifecycle.started: no clock'])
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
                throw new Error('a session is still working here')
              },
            },
          },
        }),
      },
      { module: defineModule<UiPlugin>({ name: 'automations', ui: { lifecycle: { projectRemoved: () => ({ removed: ['.scheduler'], kept: [] }) } } }) },
    ],
    errors,
  )
  assert.deepEqual(await app.lifecycle.removed(P1, { files: true }), {
    removed: ['.branches', '.scheduler'],
    kept: [{ path: '.branches/agent-1', reason: 'uncommitted work' }],
    failed: ['sessions: a session is still working here'],
  })
  assert.deepEqual(await app.lifecycle.removed(P1, { files: false }), { removed: ['.scheduler'], kept: [], failed: ['sessions: a session is still working here'] })
  assert.deepEqual(said, [true, false])
})

test('the folder the command was typed in is made a project by the first module on that takes it, which tells the others through the app; none where no module does; one that fails rejects', async () => {
  const added: string[] = []
  const asked: string[] = []
  const takes = (name: string, answer: ProjectRef | undefined) =>
    defineModule<UiPlugin>({
      name,
      ui: {
        async folderGiven(folder, lifecycle) {
          asked.push(`${name} ${folder}`)
          if (folder === '/broken') throw new Error('the folder could not be read')
          if (!answer || folder !== answer.dir) return undefined
          await lifecycle.added(answer)
          return { project: answer, added: true }
        },
      },
    })
  const app = appOf([
    { module: defineModule<UiPlugin>({ name: 'told', ui: { lifecycle: { projectAdded: project => void added.push(project.dir) } } }) },
    { module: takes('none', undefined) },
    { module: takes('first', P1) },
    { module: takes('second', P1) },
  ])
  assert.deepEqual(await app.folderGiven(P1.dir), { project: P1, added: true })
  assert.deepEqual(asked, [`none ${P1.dir}`, `first ${P1.dir}`], 'the first that takes it is the last asked')
  assert.deepEqual(added, [P1.dir])
  assert.equal(await app.folderGiven('/elsewhere'), undefined)
  await assert.rejects(app.folderGiven('/broken'), /could not be read/)
  assert.equal(await appOf([]).folderGiven(P1.dir), undefined)
})

test('a project a module refuses to have removed is not: the first reason is the one said, a module that is off is asked too, and one that cannot check refuses', async () => {
  let words: string | undefined
  let broken = false
  const app = appOf([
    { module: defineModule<UiPlugin>({ name: 'silent', ui: { lifecycle: {} } }) },
    { module: defineModule<UiPlugin>({ name: 'off', plugin: { scope: 'project' }, ui: { lifecycle: { removalRefused: () => words } } }) },
    { module: defineModule<UiPlugin>({ name: 'checks', ui: { lifecycle: { removalRefused: async () => (broken ? Promise.reject(new Error('disk gone')) : undefined) } } }) },
  ])
  assert.equal(await app.lifecycle.refusal(P1), undefined)
  broken = true
  assert.equal(await app.lifecycle.refusal(P1), 'checks could not check whether the project may be removed: disk gone')
  words = 'Stop it first.'
  assert.equal(await app.lifecycle.refusal(P1), 'Stop it first.')
})

test('a plugin switched on in a project: the modules on there are told it came on', async () => {
  const told: string[] = []
  const app = appOf([
    { module: defineModule<UiPlugin>({ name: 'automations', ui: { lifecycle: { pluginSwitchedOn: (name, project) => void told.push(`${name} in ${project?.id ?? 'every project'}`) } } }) },
    { module: defineModule({ name: 'github-auto-reply', plugin: { scope: 'project' } }) },
  ])
  await app.switchPlugin('github-auto-reply', true, P1)
  assert.equal(await app.plugins.enabled('github-auto-reply', P1), true)
  assert.equal(await app.plugins.enabled('github-auto-reply', P2), false)
  assert.deepEqual(told, ['github-auto-reply in p1'])
  await app.switchPlugin('github-auto-reply', false, P1)
  assert.deepEqual(told, ['github-auto-reply in p1'], 'nothing is told of one switched off')
})

test('a project added tells the modules on in it of each plugin on there, as its switch does, after the project itself; a plugin that is off is not told of', async () => {
  const told: string[] = []
  const P3: ProjectRef = { id: 'p3', name: 'Three', dir: '/projects/three' }
  const app = appOf([
    {
      module: defineModule<UiPlugin>({
        name: 'automations',
        ui: { lifecycle: { projectAdded: project => void told.push(`added ${project.id}`), pluginSwitchedOn: (name, project) => void told.push(`${name} in ${project?.id ?? 'every project'}`) } },
      }),
    },
    { module: defineModule({ name: 'github-auto-reply', plugin: { scope: 'project' } }) },
    { module: defineModule({ name: 'tickets', plugin: { scope: 'project' } }) },
    { module: defineModule({ name: 'github' }) },
  ])
  await app.switchPlugin('github-auto-reply', true)
  await app.switchPlugin('tickets', true, P1)
  told.length = 0
  await app.lifecycle.added(P3)
  assert.deepEqual(told, ['added p3', 'github-auto-reply in p3'])
})
