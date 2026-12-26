import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Store } from '@openagt/local-data'
import type { AppContext, AppLifecycle } from './app.js'
import { createHooks, DISTRIBUTION_ENV, loadDistribution, loadHandedDown, type DistributionEntry, type HandlerError } from './loader.js'
import { defineModule, type ModuleDefinition } from './module.js'
import { RunOrder } from './order.js'
import type { ProjectRef } from './project.js'
import type { RunAgent } from './agent.js'
import type { RunFolders, RunRepos, RunStep } from './run.js'
import { fakeHost, fakeRun, memoryStore } from './testing.js'

// The loader: a distribution checked, its modules' hooks called in order, a plugin's only where it
// is on, and a handler that throws told and gone past.

const P1: ProjectRef = { id: 'p1', name: 'One', dir: '/projects/one' }
const P2: ProjectRef = { id: 'p2', name: 'Two', dir: '/projects/two' }

function hooksOf(entries: DistributionEntry[], errors: HandlerError[] = []) {
  return createHooks(entries, { store: memoryStore(), onError: error => errors.push(error), projects: async () => [P1, P2] })
}

const marker = (name: string, order: number, done: string[]): RunStep => ({ order, name, run: () => void done.push(name) })

/** A coding agent that never runs: enough for the loader, which only lists it. */
const agent = (id: string): RunAgent => ({ id, label: id, ready: async () => ({ problems: [], warnings: [] }), driver: () => { throw new Error('no runs here') } })

const messages = (errors: HandlerError[]): string[] => errors.map(error => `${error.module} ${error.hook}: ${(error.error as Error).message}`)

test('a distribution that is wrong is refused, saying what is wrong', () => {
  const refused = (entries: DistributionEntry[], said: RegExp) => assert.throws(() => createHooks(entries), said)
  refused([{ module: defineModule({ name: 'Git', hooks: {} }) }], /"Git" is no module name/)
  refused([{ module: defineModule({ name: 'github', hooks: {} }) }, { module: defineModule({ name: 'github', hooks: {} }) }], /Two modules are named github/)
  refused([{ module: { name: 'github', hooks: { 'run.steps': [] } } as unknown as ModuleDefinition }], /github fills run.steps, which is no hook/)
  refused([{ module: defineModule({ name: 'github', hooks: {} }), on: true }], /github is a core module, always on/)
  refused([{ module: { name: 'notifications-command', plugin: { scope: 'machine' }, hooks: {} } as unknown as ModuleDefinition }], /notifications-command keeps its Enabled row nowhere/)
  refused([{ module: defineModule({ name: 'github', hooks: { 'run.step': [{ order: Number.NaN, name: 'account', run: () => {} }] } }) }], /github's step "account" stands at no order/)
  refused([{ module: defineModule({ name: 'bridge-elsewhere', hooks: { 'app.route': [{ path: '/bridge', handle: () => {} }] } }) }], /bridge-elsewhere's route "\/bridge" is no route's path/)
  refused([{ module: defineModule({ name: 'bridge-elsewhere', hooks: { 'app.route': [{ path: '/_bridge/start', handle: () => {} }] } }) }], /bridge-elsewhere's route "\/_bridge\/start" is no route's path/)
  refused([{ module: defineModule({ name: 'safe', hooks: { 'cli.command': [{ name: '--vm', about: 'The VM.', run: async () => 0 }] } }) }], /safe's command "--vm" is no word of the openagent command/)
})

test("a run's steps go by order; at the same order, by the distribution's order, then by each module's own", async () => {
  const done: string[] = []
  const hooks = hooksOf([
    { module: defineModule({ name: 'agent-driver', hooks: { 'run.step': [marker('turns', RunOrder.RUN, done), marker('record', RunOrder.RECORD, done)] } }) },
    { module: defineModule({ name: 'git-branches', hooks: { 'run.step': [marker('reclaim', RunOrder.CLEANUP, done), marker('worktree', RunOrder.WORKSPACE, done)] } }) },
    { module: defineModule({ name: 'github', hooks: { 'run.step': [marker('pull request', RunOrder.RECORD, done), marker('account', RunOrder.ACCOUNTS, done)] } }) },
  ])
  assert.deepEqual(
    (await hooks.steps({ options: {} })).map(step => `${step.module}: ${step.name}`),
    ['github: account', 'git-branches: worktree', 'agent-driver: turns', 'agent-driver: record', 'github: pull request', 'git-branches: reclaim'],
  )
  const result = await hooks.run(fakeRun({ settings: hooks.settings }))
  assert.deepEqual(done, ['account', 'worktree', 'turns', 'record', 'pull request', 'reclaim'])
  assert.deepEqual(result, { outcome: { status: 'done' }, errors: [] })
})

test('a plugin is off until its Enabled row is on, in the scope it keeps the row; a core module is always on', async () => {
  const hooks = hooksOf([
    { module: defineModule({ name: 'tickets', plugin: { scope: 'project' }, hooks: {} }) },
    { module: defineModule({ name: 'queue', plugin: { scope: 'project' }, hooks: {} }), on: true },
    { module: defineModule({ name: 'notifications-command', plugin: { scope: 'computer' }, hooks: {} }) },
    { module: defineModule({ name: 'ask', plugin: { scope: 'computer' }, hooks: {} }), on: true },
    { module: defineModule({ name: 'github', hooks: {} }) },
  ])
  assert.equal(await hooks.enabled('github'), true)
  assert.equal(await hooks.enabled('ask'), true, 'the distribution starts ask on')
  assert.equal(await hooks.enabled('notifications-command'), false)
  assert.equal(await hooks.enabled('tickets', P1), false)
  await hooks.setEnabled('tickets', true, P1)
  await hooks.setEnabled('queue', false, P1)
  await hooks.setEnabled('notifications-command', true)
  await hooks.setEnabled('ask', false)
  assert.equal(await hooks.enabled('tickets', P1), true)
  assert.equal(await hooks.enabled('tickets', P2), false, 'each project has its own row')
  assert.equal(await hooks.enabled('queue', P1), false)
  assert.equal(await hooks.enabled('queue', P2), true)
  assert.equal(await hooks.enabled('tickets'), false, 'a plugin kept per project, where no project is named, is as every project has it: as the distribution starts it, off')
  assert.equal(await hooks.enabled('queue'), true, 'or on')
  assert.equal(await hooks.enabled('notifications-command'), true)
  assert.equal(await hooks.enabled('ask'), false)
  assert.equal(await hooks.enabled('nothing'), false)
  await assert.rejects(hooks.setEnabled('github', false), /github is a core module, always on/)
  await assert.rejects(hooks.setEnabled('nothing', true), /No module is named nothing/)
})

test('a plugin kept per project is switched for every project, and a project switched there keeps its own until it follows again', async () => {
  const hooks = hooksOf([{ module: defineModule({ name: 'tickets', plugin: { scope: 'project' }, hooks: {} }) }])
  const on = async (): Promise<boolean[]> => [await hooks.enabled('tickets'), await hooks.enabled('tickets', P1), await hooks.enabled('tickets', P2)]
  await hooks.setEnabled('tickets', true)
  assert.deepEqual(await on(), [true, true, true], 'every project, and a session with no project')
  await hooks.setEnabled('tickets', false, P1)
  assert.deepEqual(await on(), [true, false, true], 'off in one')
  await hooks.setEnabled('tickets', false)
  await hooks.setEnabled('tickets', true, P2)
  assert.deepEqual(await on(), [false, false, true])
  await hooks.setEnabled('tickets', true)
  assert.deepEqual(await on(), [true, false, true], 'its own stays')
  await hooks.setEnabled('tickets', true, P1)
  await hooks.setEnabled('tickets', false)
  assert.deepEqual(await on(), [false, false, true], 'switched to what every project has, it follows again; one that came to say the same is still its own')
})

test("a question of every module's rows reads each scope's settings once, and only the rows of the modules that fill the hook asked; the modules on are every one's", async () => {
  const store = memoryStore()
  const reads: string[] = []
  const counting: Store = { ...store, read: (scope, path) => (reads.push(`${scope.kind} ${path}`), store.read(scope, path)) }
  const step = (name: string): RunStep => ({ order: RunOrder.RUN, name, run: () => {} })
  const hooks = createHooks(
    [
      { module: defineModule({ name: 'tickets', plugin: { scope: 'project' }, hooks: { 'run.step': [step('tickets')] } }), on: true },
      { module: defineModule({ name: 'queue', plugin: { scope: 'project' }, hooks: { 'run.step': [step('queue')] } }), on: true },
      { module: defineModule({ name: 'browser', plugin: { scope: 'project' }, hooks: { 'run.step': [step('browser')] } }) },
      { module: defineModule({ name: 'notifications-command', plugin: { scope: 'computer' }, hooks: { 'run.step': [step('notifications-command')] } }), on: true },
      { module: defineModule({ name: 'discord', plugin: { scope: 'person' }, hooks: { 'app.attention': async () => [] } }), on: true },
    ],
    { store: counting, onError: () => {} },
  )
  assert.deepEqual((await hooks.steps({ project: P1, options: {} })).map(one => one.name), ['tickets', 'queue', 'notifications-command'])
  assert.deepEqual(reads.sort(), ['computer settings.json', 'project settings.json'], "discord's row is not read: it gives no step")
  reads.length = 0
  assert.deepEqual((await hooks.on(P1)).map(module => module.name), ['tickets', 'queue', 'notifications-command', 'discord'])
  assert.deepEqual(reads.sort(), ['computer settings.json', 'person settings.json', 'project settings.json'])
})

test("what a step tells the agent is its plugin's, by its package; a core module's is OpenAgent's own", async () => {
  const tells = (text: string): RunStep => ({ order: RunOrder.CONTEXT, name: 'tell', run: ctx => void ctx.context.push({ text }) })
  const hooks = hooksOf([
    { module: defineModule({ name: 'projects', hooks: { 'run.step': [tells('Your repos are here.')] } }), package: '@openagt/projects' },
    { module: defineModule({ name: 'ask', plugin: { scope: 'project' }, hooks: { 'run.step': [tells('A person answers.')] } }), package: '@openagt/ask', on: true },
  ])
  const ctx = fakeRun({ project: P1, settings: hooks.settings })
  await hooks.run(ctx)
  assert.deepEqual(ctx.context, [{ text: 'Your repos are here.' }, { text: 'A person answers.', plugin: '@openagt/ask' }])
})

test('a run goes without the plugins its options name: none of their steps, skills or items; a core module named there stays on', async () => {
  const done: string[] = []
  const hooks = hooksOf([
    {
      module: defineModule({
        name: 'github',
        hooks: { 'run.step': [marker('account', RunOrder.ACCOUNTS, done)], 'run.skills': () => [{ name: 'github', dir: '/skills/github', command: 'github' }] },
      }),
    },
    {
      module: defineModule({
        name: 'browser',
        plugin: { scope: 'project' },
        hooks: {
          'run.step': [marker('chrome', RunOrder.CONTEXT, done)],
          'run.skills': () => [{ name: 'browser', dir: '/skills/browser', command: 'browser' }],
          'app.attention': () => [{ kind: 'setup', scope: 'project', words: 'Chrome is missing' }],
        },
      }),
    },
  ])
  await hooks.setEnabled('browser', true, P1)
  const every = { project: P1, options: {} }
  const without = { project: P1, options: { plugins: { without: ['browser', 'github'] } } }
  assert.deepEqual((await hooks.steps(every)).map(step => step.name), ['account', 'chrome'])
  assert.deepEqual((await hooks.steps(without)).map(step => step.name), ['account'])
  assert.deepEqual((await hooks.skills(every)).map(skill => `${skill.module}: ${skill.name}`), ['github: github', 'browser: browser'])
  assert.deepEqual((await hooks.skills(without)).map(skill => skill.name), ['github'])
  assert.deepEqual(await hooks.attention(every), { items: [{ kind: 'setup', scope: 'project', words: 'Chrome is missing', module: 'browser' }], whole: true })
  assert.deepEqual(await hooks.attention(without), { items: [], whole: true })
  assert.deepEqual((await hooks.steps({ project: P2, options: {} })).map(step => step.name), ['account'], 'the browser is off in p2')
  assert.deepEqual((await hooks.skills({ project: P2 }, { every: true })).map(skill => skill.name), ['github', 'browser'], "a clean-up asks every module's skills, a plugin that is off too")
})

test("a leg goes with the plugins its options name, switched off where it runs: their steps and skills; one it goes without stays off (#2770)", async () => {
  const done: string[] = []
  const hooks = hooksOf([
    {
      module: defineModule({
        name: 'replies',
        plugin: { scope: 'project' },
        hooks: { 'run.step': [marker('owed', RunOrder.CONTEXT, done)], 'run.skills': () => [{ name: 'reply', dir: '/skills/reply', command: 'replies' }] },
      }),
    },
  ])
  const off = { project: P1, options: {} }
  const going = { project: P1, options: { plugins: { with: ['replies'] } } }
  assert.deepEqual((await hooks.steps(off)).map(step => step.name), [], 'off in p1')
  assert.deepEqual((await hooks.steps(going)).map(step => step.name), ['owed'])
  assert.deepEqual((await hooks.skills(going)).map(skill => skill.name), ['reply'])
  assert.deepEqual((await hooks.steps({ project: P1, options: { plugins: { with: ['replies'], without: ['replies'] } } })).map(step => step.name), [])
})

test('asked about this computer, a plugin kept per project is asked where it is on in a project, and handed the projects it is on in', async () => {
  const told: string[][] = []
  const hooks = hooksOf([
    {
      module: defineModule({
        name: 'tickets',
        plugin: { scope: 'project' },
        hooks: {
          'app.attention': async (_args, app) => {
            const projects = await app.projects()
            told.push(projects.map(project => project.id))
            return [{ kind: 'setup', scope: 'computer', words: 'Populate the tickets' }]
          },
        },
      }),
    },
  ])
  assert.deepEqual(await hooks.attention({}), { items: [], whole: true }, 'on in no project, nothing is asked')
  await hooks.setEnabled('tickets', true, P2)
  assert.deepEqual(await hooks.attention({}), { items: [{ kind: 'setup', scope: 'computer', words: 'Populate the tickets', module: 'tickets' }], whole: true })
  assert.deepEqual(await hooks.attention({ options: { plugins: { without: ['tickets'] } } }), { items: [], whole: true }, 'nor where the options go without it')
  assert.deepEqual(told, [['p2']])
})

test('asked about this computer, a plugin kept per project that the distribution starts on is asked, as on in no project yet', async () => {
  const hooks = hooksOf([{ module: defineModule({ name: 'ask', plugin: { scope: 'project' }, hooks: { 'app.attention': () => [{ kind: 'waiting', scope: 'run', run: 's1', words: 'Needs answer' }] } }), on: true }])
  assert.deepEqual(await hooks.attention({}), { items: [{ kind: 'waiting', scope: 'run', run: 's1', words: 'Needs answer', module: 'ask' }], whole: true })
})

test('a second skill, coding agent or host of one name is left out and told; a handler that throws is told, and the others are still asked', async () => {
  const errors: HandlerError[] = []
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'agent-driver-claude-code', hooks: { 'run.agent': [agent('claude-code')], 'run.skills': () => [{ name: 'shared', dir: '/a' }] } }) },
      { module: defineModule({ name: 'copycat', hooks: { 'run.agent': [agent('claude-code')], 'run.skills': () => [{ name: 'shared', dir: '/b' }, { name: 'own', dir: '/c' }] } }) },
      {
        module: defineModule({
          name: 'broken',
          hooks: {
            'run.skills': () => {
              throw new Error('no skills today')
            },
            'app.attention': async () => {
              throw new Error('no idea')
            },
            'run.host': [fakeHost({ id: 'here' })],
          },
        }),
      },
      {
        module: defineModule({
          name: 'notifications-command',
          hooks: {
            'run.host': [fakeHost({ id: 'here' }), fakeHost({ id: 'there' })],
            'app.attention': () => [{ kind: 'waiting', scope: 'run', run: 'r1', words: 'Needs an answer', fix: { label: 'Answer', action: 'answer' } }],
          },
        }),
      },
    ],
    errors,
  )
  assert.deepEqual((await hooks.skills({ project: P1 })).map(skill => `${skill.module}: ${skill.name} at ${String(skill.dir)}`), ['agent-driver-claude-code: shared at /a', 'copycat: own at /c'])
  assert.deepEqual((await hooks.agents()).map(agent => agent.id), ['claude-code'])
  assert.deepEqual((await hooks.hosts()).map(host => host.id), ['here', 'there'])
  // The module that threw gave nothing, and says the read is not whole: its items are not known to be gone.
  assert.deepEqual(await hooks.attention({}), { items: [{ kind: 'waiting', scope: 'run', run: 'r1', words: 'Needs an answer', fix: { label: 'Answer', action: 'answer' }, module: 'notifications-command' }], whole: false })
  assert.deepEqual(messages(errors), [
    'broken run.skills: no skills today',
    'copycat run.skills: agent-driver-claude-code gives a skill named shared already',
    'copycat run.agent: agent-driver-claude-code gives a coding agent claude-code already',
    'notifications-command run.host: broken gives a host here already',
    'broken app.attention: no idea',
  ])
})

test("the routes are the modules' on, a plugin's only while it is: a second route at a path is left out and told", async () => {
  const errors: HandlerError[] = []
  const bridge = { path: '/_bridge', handle: () => {} }
  const copied = { path: '/_bridge', handle: () => {} }
  const copy = { path: '/_copy', handle: () => {} }
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'bridge-elsewhere', plugin: { scope: 'computer' }, hooks: { 'app.route': [bridge] } }) },
      { module: defineModule({ name: 'copycat', hooks: { 'app.route': [copied, copy] } }) },
    ],
    errors,
  )
  assert.deepEqual(await hooks.routes(), [copied, copy])
  assert.deepEqual(messages(errors), [])
  await hooks.setEnabled('bridge-elsewhere', true)
  assert.deepEqual(await hooks.routes(), [bridge, copy])
  assert.deepEqual(messages(errors), ['copycat app.route: bridge-elsewhere gives a route at /_bridge already'])
})

test('git reaches a remote as the first module with an account for it says; one that throws is told and gone past', async () => {
  const errors: HandlerError[] = []
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'gitlab', hooks: { 'account.access': { git: async remote => (remote.includes('gitlab') ? { env: { GIT_ASKPASS: 'gitlab' } } : undefined) } } }) },
      {
        module: defineModule({
          name: 'broken',
          hooks: {
            'account.access': {
              git: async () => {
                throw new Error('the keychain is locked')
              },
            },
          },
        }),
      },
      { module: defineModule({ name: 'github', hooks: { 'account.access': { git: async remote => (remote.includes('github') ? { env: { GH_CONFIG_DIR: '/accounts/a' } } : undefined) } } }) },
    ],
    errors,
  )
  assert.deepEqual(await hooks.gitAccess('https://github.com/o/r'), { env: { GH_CONFIG_DIR: '/accounts/a' } })
  assert.deepEqual(await hooks.gitAccess('https://gitlab.com/o/r'), { env: { GIT_ASKPASS: 'gitlab' } })
  assert.equal(await hooks.gitAccess('https://example.com/o/r'), undefined)
  assert.deepEqual(messages(errors), ['broken account.access: the keychain is locked', 'broken account.access: the keychain is locked'])
})

test('the agents assigned to an issue are what every module on in the project that keeps such work: an issue once, in any case, its agents each once; one that throws names nobody and is told (#3003)', async () => {
  const errors: HandlerError[] = []
  const issue = 'https://github.com/o/r/issues/7'
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'tickets', plugin: { scope: 'project' }, hooks: { 'issue.assignedAgents': async ({ project }) => [{ issue, agents: [`run-${project.id}`, 'agent-fix'] }, { issue: 'https://github.com/o/r/issues/8', agents: [] }] } }) },
      { module: defineModule({ name: 'board', hooks: { 'issue.assignedAgents': async () => [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'run-b'] }] } }) },
      {
        module: defineModule({
          name: 'broken',
          hooks: {
            'issue.assignedAgents': async () => {
              throw new Error('the tracker is down')
            },
          },
        }),
      },
    ],
    errors,
  )
  assert.deepEqual(await hooks.assignedAgents(P1), [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'run-b'] }], 'tickets is off in the project: only the core module names its assigned agents')
  await hooks.setEnabled('tickets', true, P1)
  assert.deepEqual(await hooks.assignedAgents(P1), [{ issue, agents: ['run-p1', 'agent-fix', 'run-b'] }], 'an issue nobody works on is left out')
  assert.deepEqual(await hooks.assignedAgents(P2), [{ issue: issue.toUpperCase(), agents: ['agent-fix', 'run-b'] }])
  assert.deepEqual(messages(errors), ['broken issue.assignedAgents: the tracker is down', 'broken issue.assignedAgents: the tracker is down', 'broken issue.assignedAgents: the tracker is down'])
})

test('a pull request merged is told to every module on in its project that closes something then, in order; one that throws closed nothing and is told (#3003)', async () => {
  const errors: HandlerError[] = []
  const told: string[] = []
  const hooks = hooksOf(
    [
      {
        module: defineModule({
          name: 'tickets',
          plugin: { scope: 'project' },
          hooks: { 'pullRequest.merged': async ({ project, pullRequest, openedBy }) => (told.push(`tickets ${project.id} #${pullRequest.number}`), (await openedBy('run-1')) ? ['a.md'] : []) },
        }),
      },
      {
        module: defineModule({
          name: 'broken',
          hooks: {
            'pullRequest.merged': async () => {
              throw new Error('the disk is full')
            },
          },
        }),
      },
      { module: defineModule({ name: 'board', hooks: { 'pullRequest.merged': async ({ pullRequest }) => (told.push(`board ${pullRequest.url}`), ['card 7']) } }) },
    ],
    errors,
  )
  const pullRequest = { number: 7, url: 'https://github.com/o/r/pull/7' }
  const openedBy = async (run: string) => run === 'run-1'
  assert.deepEqual(await hooks.pullRequestMerged({ project: P1, pullRequest, openedBy }), ['card 7'], 'tickets is off in the project')
  await hooks.setEnabled('tickets', true, P1)
  assert.deepEqual(await hooks.pullRequestMerged({ project: P1, pullRequest, openedBy }), ['a.md', 'card 7'])
  assert.deepEqual(told, ['board https://github.com/o/r/pull/7', 'tickets p1 #7', 'board https://github.com/o/r/pull/7'])
  assert.deepEqual(messages(errors), ['broken pullRequest.merged: the disk is full', 'broken pullRequest.merged: the disk is full'])
})

test("a run's account is the first module answering for its repository's; a session with no project takes the first given, else the first refusal", async () => {
  const errors: HandlerError[] = []
  const refuses = (error: string) => async () => ({ ok: false as const, error })
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'gitlab', hooks: { 'account.access': { runAs: async dir => (dir === undefined ? { ok: false, error: 'no gitlab account' } : dir.includes('gitlab') ? { ok: true, login: 'lab', env: { A: 'lab' } } : undefined) } } }) },
      { module: defineModule({ name: 'broken', hooks: { 'account.access': { runAs: async () => Promise.reject(new Error('the keychain is locked')) } } }) },
      { module: defineModule({ name: 'github', hooks: { 'account.access': { runAs: async (dir, login) => (dir === undefined || dir.includes('github') ? { ok: true, login: login ?? 'hub', env: { A: 'hub' } } : undefined) } } }) },
    ],
    errors,
  )
  assert.deepEqual(await hooks.gitAccounts.runAs('/repos/gitlab'), { ok: true, login: 'lab', env: { A: 'lab' } })
  assert.deepEqual(await hooks.gitAccounts.runAs('/repos/github', 'octo'), { ok: true, login: 'octo', env: { A: 'hub' } })
  assert.equal(await hooks.gitAccounts.runAs('/repos/elsewhere'), undefined)
  assert.deepEqual(await hooks.gitAccounts.runAs(undefined), { ok: true, login: 'hub', env: { A: 'hub' } })
  assert.deepEqual(await hooksOf([{ module: defineModule({ name: 'a', hooks: { 'account.access': { runAs: refuses('first') } } }) }, { module: defineModule({ name: 'b', hooks: { 'account.access': { runAs: refuses('second') } } }) }], []).gitAccounts.runAs(undefined), { ok: false, error: 'first' })
  assert.deepEqual(messages(errors), ['broken account.access: the keychain is locked', 'broken account.access: the keychain is locked', 'broken account.access: the keychain is locked'])
})

test('the people behind commit emails are the first module answering for the repository says; nobody where none does', async () => {
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'gitlab', hooks: { 'account.access': { people: async dir => (dir.includes('gitlab') ? [] : undefined) } } }) },
      { module: defineModule({ name: 'github', hooks: { 'account.access': { people: async (dir, emails) => (dir.includes('github') ? emails.map(email => ({ email, login: email.split('@')[0]! })) : undefined) } } }) },
    ],
    [],
  )
  assert.deepEqual(await hooks.gitAccounts.people('/repos/github', ['ada@x.dev']), [{ email: 'ada@x.dev', login: 'ada' }])
  assert.deepEqual(await hooks.gitAccounts.people('/repos/gitlab', ['ada@x.dev']), [])
  assert.deepEqual(await hooks.gitAccounts.people('/repos/elsewhere', ['ada@x.dev']), [])
})

test('a branch is pushed as the first module answering for the repository pushes it; none where none does; one that answers and fails is said, never left to a push elsewhere', async () => {
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'gitlab', hooks: { 'account.access': { push: async dir => (dir.includes('gitlab') ? { ok: true } : undefined) } } }) },
      {
        module: defineModule({
          name: 'github',
          hooks: {
            'account.access': {
              push: async (dir, branch) => {
                if (dir.includes('broken')) throw new Error('GitHub not reached')
                return dir.includes('github') ? { ok: true, fork: `agent/${branch}` } : undefined
              },
            },
          },
        }),
      },
    ],
    [],
  )
  assert.deepEqual(await hooks.gitAccounts.push('/repos/github', 'b'), { ok: true, fork: 'agent/b' })
  assert.deepEqual(await hooks.gitAccounts.push('/repos/gitlab', 'b'), { ok: true })
  assert.equal(await hooks.gitAccounts.push('/repos/elsewhere', 'b'), undefined)
  assert.deepEqual(await hooks.gitAccounts.push('/repos/broken', 'b'), { ok: false, error: 'GitHub not reached' })
})

test("the app's life: modules start where they are on, and stop the last first; a project added reaches the modules on in it, a removed one every module", async () => {
  const seen: string[] = []
  const errors: HandlerError[] = []
  const lifecycle = (name: string): AppLifecycle => ({
    started: async (app: AppContext) => void seen.push(`${name} started in ${(await app.projects()).map(project => project.id).join(',') || 'none'}`),
    stopping: how => void seen.push(`${name} stopping${how?.restart ? ' to restart' : ''}`),
    projectAdded: project => void seen.push(`${name} added ${project.id}`),
    projectRemoved: project => void seen.push(`${name} removed ${project.id}`),
  })
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'projects', hooks: { 'app.lifecycle': lifecycle('projects') } }) },
      { module: defineModule({ name: 'github-auto-reply', plugin: { scope: 'project' }, hooks: { 'app.lifecycle': lifecycle('auto-reply') } }) },
      { module: defineModule({ name: 'notifications-command', plugin: { scope: 'computer' }, hooks: { 'app.lifecycle': lifecycle('notifications-command') } }) },
      {
        module: defineModule({
          name: 'scheduled-agents',
          plugin: { scope: 'computer' },
          hooks: {
            'app.lifecycle': {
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
  await hooks.setEnabled('github-auto-reply', true, P2)
  await hooks.started({ signal: new AbortController().signal, url: 'http://127.0.0.1:4200' })
  await hooks.projectAdded({ id: 'p3', name: 'Three', dir: '/projects/three' })
  await hooks.projectRemoved(P1)
  await hooks.stopping({ restart: true })
  assert.deepEqual(seen, [
    'projects started in p1,p2',
    'auto-reply started in p2',
    'projects added p3',
    'scheduler added p3',
    'projects removed p1',
    'auto-reply removed p1',
    'notifications-command removed p1',
    'scheduler removed p1',
    'scheduler stopping to restart',
    'auto-reply stopping to restart',
    'projects stopping to restart',
  ])
  assert.deepEqual(messages(errors), ['scheduled-agents app.lifecycle.started: no clock'])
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
  const hooks = hooksOf([
    { module: defineModule({ name: 'projects', hooks: { 'app.lifecycle': lifecycle('projects') } }) },
    { module: defineModule({ name: 'notifications-command', plugin: { scope: 'computer' }, hooks: { 'app.lifecycle': lifecycle('notifications-command') } }) },
    { module: defineModule({ name: 'discord', plugin: { scope: 'person' }, hooks: { 'app.lifecycle': lifecycle('discord') } }), on: true },
    { module: defineModule({ name: 'tickets', plugin: { scope: 'project' }, hooks: { 'app.lifecycle': lifecycle('tickets') } }) },
  ])
  await hooks.setEnabled('notifications-command', false)
  const app = new AbortController()
  await hooks.started({ signal: app.signal, url: 'http://127.0.0.1:4200' })
  await hooks.setEnabled('notifications-command', true)
  await hooks.setEnabled('notifications-command', true)
  await hooks.setEnabled('tickets', true, P1)
  await hooks.setEnabled('discord', false)
  assert.deepEqual(seen.splice(0), [
    'projects started at http://127.0.0.1:4200',
    'discord started at http://127.0.0.1:4200',
    'tickets started at http://127.0.0.1:4200',
    'notifications-command started at http://127.0.0.1:4200',
    'discord stopping',
  ])
  assert.deepEqual(signals.map(signal => signal.aborted), [false, true, false, false], "discord's signal is aborted: it was switched off")
  app.abort()
  await hooks.stopping()
  assert.deepEqual(seen, ['notifications-command stopping', 'tickets stopping', 'projects stopping'], 'the last started stops first')
  assert.deepEqual(signals.map(signal => signal.aborted), [true, true, true, true])
  await hooks.setEnabled('notifications-command', false)
  await hooks.setEnabled('notifications-command', true)
  assert.deepEqual(seen, ['notifications-command stopping', 'tickets stopping', 'projects stopping'], 'nothing starts once the app stopped')
})

test("a distribution is loaded from its packages' ./module entries, through the import it passes", async () => {
  const packages: Record<string, unknown> = {
    '@openagt/github/module': { default: defineModule({ name: 'github', hooks: {} }) },
    '@openagt/tickets/module': { default: defineModule({ name: 'tickets', plugin: { scope: 'project' }, hooks: {} }) },
  }
  const load = async (specifier: string): Promise<unknown> => {
    if (!(specifier in packages)) throw new Error(`Cannot find ${specifier}`)
    return packages[specifier]
  }
  const hooks = await loadDistribution([{ package: '@openagt/github' }, { package: '@openagt/tickets', on: true }], load, { store: memoryStore() })
  assert.deepEqual(
    hooks.modules.map(module => module.name),
    ['github', 'tickets'],
  )
  assert.equal(await hooks.enabled('tickets', P1), true)
  assert.equal(hooks.ofPackage('@openagt/tickets')?.name, 'tickets', 'a package is known by the module it is')
  assert.equal(hooks.ofPackage('@openagt/ui-pane-files'), undefined)
  await assert.rejects(loadDistribution([{ package: '@openagt/nothing' }], load), /Cannot find @openagt\/nothing\/module/)
  await assert.rejects(loadDistribution([{ package: '@openagt/bare' }], async () => ({ default: 42 })), /@openagt\/bare\/module default-exports no module/)
})

test("a distribution handed down is loaded from its file, each package resolved from the file's own place, a package with no Node part skipped, and a module it lists as it is", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hooks-distribution-'))
  try {
    const thing = join(dir, 'node_modules', '@openagt', 'thing')
    await mkdir(thing, { recursive: true })
    await writeFile(join(thing, 'package.json'), JSON.stringify({ name: '@openagt/thing', type: 'module', exports: { './module': './module.js' } }))
    await writeFile(join(thing, 'module.js'), "export default { name: 'thing', hooks: {} }\n")
    // A package with a UI part alone, and one with a skill's text alone: no Node part to load.
    const pane = join(dir, 'node_modules', '@openagt', 'pane')
    await mkdir(pane, { recursive: true })
    await writeFile(join(pane, 'package.json'), JSON.stringify({ name: '@openagt/pane', type: 'module', exports: { './dashboard': './dashboard.js', './package.json': './package.json' } }))
    const skill = join(dir, 'node_modules', '@openagt', 'skill')
    await mkdir(skill, { recursive: true })
    await writeFile(join(skill, 'package.json'), JSON.stringify({ name: '@openagt/skill' }))
    const file = join(dir, 'distribution.mjs')
    await writeFile(file, "export default [{ package: '@openagt/thing' }, { package: '@openagt/pane' }, { package: '@openagt/skill' }, { module: { name: 'fake-runs', hooks: {} } }]\n")
    assert.deepEqual((await loadHandedDown({ [DISTRIBUTION_ENV]: file }))?.map(entry => entry.module.name), ['thing', 'fake-runs'])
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
  const errors: HandlerError[] = []
  const hooks = createHooks([{ module: defineModule({ name: 'notifications-command', plugin: { scope: 'computer' }, hooks: {} }), on: true }], { store: { ...memoryStore(), read: () => Promise.reject(new Error('EACCES')) }, onError: error => errors.push(error) })
  assert.equal(await hooks.enabled('notifications-command'), false)
  assert.deepEqual(messages(errors), ['notifications-command enabled: EACCES'])
})

test('a project removed with its files: each module answers what it removed and kept there, one that refuses is a line of what failed, and the others still clean up', async () => {
  const errors: HandlerError[] = []
  const said: boolean[] = []
  const hooks = hooksOf(
    [
      { module: defineModule({ name: 'git-branches', hooks: { 'app.lifecycle': { projectRemoved: (_project, _app, { files }) => (said.push(files), files ? { removed: ['.branches'], kept: [{ path: '.branches/agent-1', reason: 'uncommitted work' }] } : undefined) } } }) },
      {
        module: defineModule({
          name: 'agent-driver',
          hooks: {
            'app.lifecycle': {
              projectRemoved: () => {
                throw new Error('a run is still working here')
              },
            },
          },
        }),
      },
      { module: defineModule({ name: 'scheduled-agents', hooks: { 'app.lifecycle': { projectRemoved: () => ({ removed: ['.scheduler'], kept: [] }) } } }) },
    ],
    errors,
  )
  assert.deepEqual(await hooks.projectRemoved(P1, { files: true }), {
    removed: ['.branches', '.scheduler'],
    kept: [{ path: '.branches/agent-1', reason: 'uncommitted work' }],
    failed: ['agent-driver: a run is still working here'],
  })
  assert.deepEqual(await hooks.projectRemoved(P1), { removed: ['.scheduler'], kept: [], failed: ['agent-driver: a run is still working here'] })
  assert.deepEqual(said, [true, false])
})

test("the folder the command was typed in: the first module that answers makes it a project, and the modules on in it are told when it was added just now", async () => {
  const added: string[] = []
  const hooks = hooksOf([
    { module: defineModule({ name: 'other', hooks: { 'app.lifecycle': { folderGiven: async () => undefined, projectAdded: project => void added.push(`other ${project.id}`) } } }) },
    { module: defineModule({ name: 'projects', hooks: { 'app.lifecycle': { folderGiven: async folder => ({ project: { ...P2, dir: folder }, added: folder === '/projects/two' }) } } }) },
  ])
  assert.deepEqual(await hooks.folderGiven('/projects/two'), { project: P2, added: true })
  assert.deepEqual(await hooks.folderGiven('/projects/two/src').then(given => given?.added), false)
  assert.deepEqual(added, ['other p2'])
})

test('a project may not go while a module refuses it: the first refusal is said, one that cannot tell refuses in its words, and with none refusing it may', async () => {
  const errors: HandlerError[] = []
  const asked: string[] = []
  const refusing = (name: string, reason: (project: ProjectRef) => string | undefined): DistributionEntry => ({
    module: defineModule({ name, hooks: { 'app.lifecycle': { refuseRemoval: project => (asked.push(name), reason(project)) } } }),
  })
  const quiet = hooksOf([refusing('free', () => undefined)])
  assert.equal(await quiet.lifecycle.refusal(P1), undefined)
  const busy = hooksOf([refusing('free', () => undefined), refusing('runs', project => `An agent is working in ${project.name}.`), refusing('later', () => 'not asked')])
  asked.length = 0
  assert.equal(await busy.lifecycle.refusal(P1), 'An agent is working in One.')
  assert.deepEqual(asked, ['free', 'runs'], 'the first refusal is the answer')
  const broken = hooksOf([refusing('runs', () => { throw new Error('the locks could not be read') })], errors)
  assert.equal(await broken.lifecycle.refusal(P1), 'runs could not tell whether the project may go: the locks could not be read')
  assert.deepEqual(errors.map(error => `${error.module} ${error.hook}`), ['runs app.lifecycle.refuseRemoval'])
})

test("a module's app lists the runs of a project, or of no project, as every host there lists them", async () => {
  const here = fakeHost({ id: 'here' })
  const there = fakeHost({ id: 'there' })
  const seen: AppContext[] = []
  const hooks = hooksOf([
    { module: defineModule({ name: 'agent-driver', hooks: { 'run.host': [here] } }) },
    { module: defineModule({ name: 'host-elsewhere', hooks: { 'run.host': [there] } }) },
    { module: defineModule({ name: 'git-branches', hooks: { 'app.attention': (_args, app) => (seen.push(app), []) } }) },
  ])
  await here.start({ project: P1, prompt: 'one', options: {} })
  await there.start({ project: P1, prompt: 'two', options: {} })
  await here.start({ prompt: 'none', options: {} })
  await hooks.attention({ project: P1 })
  const app = seen[0]!
  assert.deepEqual((await app.runs(P1)).map(run => `${run.host}: ${run.prompt}`), ['here: one', 'there: two'])
  assert.deepEqual((await app.runs()).map(run => run.prompt), ['none'])
})

test('a plugin switched on brings the plugins it needs on with it, where it is, and the modules on there are told it came on', async () => {
  const told: string[] = []
  const hooks = hooksOf([
    { module: defineModule({ name: 'scheduled-agents', plugin: { scope: 'project' }, hooks: { 'app.lifecycle': { pluginSwitchedOn: (name, project) => void told.push(`${name} in ${project?.id ?? 'every project'}`) } } }) },
    { module: defineModule({ name: 'github-auto-reply', plugin: { scope: 'project', needs: ['scheduled-agents'] }, hooks: {} }) },
  ])
  await hooks.setEnabled('github-auto-reply', true, P1)
  assert.equal(await hooks.enabled('github-auto-reply', P1), true)
  assert.equal(await hooks.enabled('scheduled-agents', P1), true, 'one switch is enough: what it works through came on with it')
  assert.equal(await hooks.enabled('scheduled-agents', P2), false, 'where it is alone')
  assert.deepEqual(told, ['github-auto-reply in p1'])
  // Switched off, what it needed stays as it is: other plugins may need it too.
  await hooks.setEnabled('github-auto-reply', false, P1)
  assert.equal(await hooks.enabled('scheduled-agents', P1), true)
})

test('a project added tells the modules on in it of each plugin on there, as its switch does, after the project itself; a plugin that is off is not told of', async () => {
  const told: string[] = []
  const P3: ProjectRef = { id: 'p3', name: 'Three', dir: '/projects/three' }
  const hooks = hooksOf([
    {
      module: defineModule({
        name: 'scheduled-agents',
        plugin: { scope: 'project' },
        hooks: { 'app.lifecycle': { projectAdded: project => void told.push(`added ${project.id}`), pluginSwitchedOn: (name, project) => void told.push(`${name} in ${project?.id ?? 'every project'}`) } },
      }),
    },
    { module: defineModule({ name: 'github-auto-reply', plugin: { scope: 'project', needs: ['scheduled-agents'] }, hooks: {} }) },
    { module: defineModule({ name: 'tickets', plugin: { scope: 'project' }, hooks: {} }) },
    { module: defineModule({ name: 'github', hooks: {} }) },
  ])
  await hooks.setEnabled('github-auto-reply', true)
  await hooks.setEnabled('tickets', true, P1)
  told.length = 0
  await hooks.projectAdded(P3)
  assert.deepEqual(told, ['added p3', 'github-auto-reply in p3'])
})

test("the runs' folders and the repos they are given are the first module's that keeps them; none where no module does", async () => {
  const folders = (): RunFolders => ({ placeOf: async folder => folder, find: async () => undefined, list: async () => [], remove: async () => {}, reclaim: async () => ({ reclaimed: true }) })
  const repos = (): RunRepos => ({ named: async () => [], add: async run => ({ repos: [...run.repos] }), found: async () => [], folderOf: (id, name) => `${id}/${name}`, watch: () => () => {} })
  const first = defineModule({ name: 'git-branches', hooks: { 'run.folder': folders(), 'run.repos': repos() } })
  const second = defineModule({ name: 'other-folders', hooks: { 'run.folder': folders(), 'run.repos': repos() } })
  const hooks = hooksOf([{ module: defineModule({ name: 'github', hooks: {} }) }, { module: first }, { module: second }])
  assert.equal(await hooks.folders(), first.hooks['run.folder'])
  assert.equal(await hooks.repos(), first.hooks['run.repos'])

  const none = hooksOf([{ module: defineModule({ name: 'github', hooks: {} }) }])
  assert.equal(await none.folders(), undefined)
  assert.equal(await none.repos(), undefined)
})
