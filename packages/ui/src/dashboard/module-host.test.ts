import '../../../../scripts/only-by-test-node.mjs'
import { fakeSessions } from '@openagt/sessions/testing'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computerRpcHost } from '../testing.js'
import { fakePlugins, memorySettings } from '@openagt/plugins/testing'
import { runSummary } from '@openagt/sessions/testing'
import { callModuleFunction, computerHost, serverHost, MAX_CALL_INPUT, type AppOfHost, type ServerHostDeps } from './module-host.js'
import { pullRequestState } from './pr-states.js'
import { asCaller } from '../team/caller.js'

/** The app a host is made of in a test: settings in memory, no module that gives anything, and a lifecycle that tells nobody. */
const SETTINGS: AppOfHost = { plugins: { ...fakePlugins(), settings: memorySettings() }, lifecycle: computerRpcHost().lifecycle }

/** A project whose runs' host knows nothing of any run: what a call about none is given. */
const NO_RUNS: ServerHostDeps = {
  sessions: fakeSessions(),
  projects: async () => [{ id: 'p', name: 'p', dir: '/p' }],
  project: async () => ({ id: 'p', name: 'p', dir: '/p' }),
  runs: async () => [],
  questions: async () => [],
  say: async () => {
    throw new Error('unknown session')
  },
  record: async () => {
    throw new Error('unknown session')
  },
  note: async () => {},
}

test('a function is given the project it is called in, as its caller reads it, and none in a session with no project', async () => {
  assert.deepEqual(await serverHost('/p', SETTINGS, NO_RUNS).project(), { id: 'p', name: 'p', dir: '/p' })
  assert.equal(await serverHost('/sessions', SETTINGS, { ...NO_RUNS, project: async () => undefined }).project(), undefined)
})

test("the project's runs are its sessions' to list, all of them or the ones named; a string that is no run's id is never asked about, nor taken for all of them", async () => {
  const asked: unknown[] = []
  const found = runSummary({ id: '2026-09-16T14-01-00-000Z', checkout: '/p/.branches/agent-a' })
  const host = serverHost('/p', SETTINGS, { ...NO_RUNS, runs: async wanted => (asked.push(wanted), [found]) })
  assert.deepEqual(await host.runs(), [found])
  assert.deepEqual(await host.runs({ ids: [found.id, '../etc'], since: '2026-09-01T00:00:00.000Z' }), [found])
  assert.deepEqual(await host.runs({ ids: ['../etc'] }), [])
  assert.deepEqual(await host.runs({ ids: [undefined as unknown as string] }), [])
  assert.deepEqual(asked, [{}, { ids: [found.id], since: '2026-09-01T00:00:00.000Z' }])
})

test("a run's open questions and a line said to it go by the run's id; a string that is no run's id is asked nothing and told nothing", async () => {
  const run = '2026-09-16T14-01-00-000Z'
  const question = { id: '2026-09-16T14:02:00.000Z', title: 'Which one?', options: [{ id: 'a', label: 'A' }] }
  const said: [string, unknown][] = []
  const host = serverHost('/p', SETTINGS, {
    ...NO_RUNS,
    questions: async agentId => (agentId === run ? [question] : []),
    say: async (agentId, line) => void said.push([agentId, line]),
  })
  assert.deepEqual(await host.questions(run), [question])
  assert.deepEqual(await host.questions('../etc'), [])
  await host.say(run, { kind: 'answer', question: 'Which one?', answer: 'A' })
  await assert.rejects(host.say('../etc', { kind: 'answer', question: 'Which one?', answer: 'A' }), /unknown session/)
  assert.deepEqual(said, [[run, { kind: 'answer', question: 'Which one?', answer: 'A' }]])
})

test("what a press did is written down on a run by its id alone, as a module's facts, and how pull requests stand is kept for the lists of runs", async () => {
  const written: unknown[][] = []
  const host = serverHost('/p', SETTINGS, { ...NO_RUNS, record: async (...args) => void written.push(args) })
  await host.record('r1', { github: { pr: { number: 5, url: 'https://github.com/o/r/pull/5' } } })
  await assert.rejects(host.record('../etc', { github: { pr: { number: 5, url: 'u' } } }), /unknown session/)
  await assert.rejects(host.record('r1', null as never), /one slice per module/)
  assert.deepEqual(written, [['r1', { github: { pr: { number: 5, url: 'https://github.com/o/r/pull/5' } } }]])
  host.pullRequestsRead([{ url: 'https://github.com/o/r/pull/5', state: 'merged', title: 'A fix' }])
  assert.deepEqual(pullRequestState('https://github.com/o/r/pull/5'), { state: 'merged', title: 'A fix' })
  // Its branch and its own lines added and taken out, where the read said them.
  host.pullRequestsRead([{ url: 'https://github.com/o/r/pull/6', state: 'open', branch: 'agent-b', additions: 12, deletions: 3 }])
  assert.deepEqual(pullRequestState('https://github.com/o/r/pull/6'), { state: 'open', branch: 'agent-b', diff: { additions: 12, deletions: 3 } })
  // A later read that does not say them (the list of what waits on the person) leaves them as they were, its branch too.
  host.pullRequestsRead([{ url: 'https://github.com/o/r/pull/6', state: 'open', title: 'B' }])
  assert.deepEqual(pullRequestState('https://github.com/o/r/pull/6'), { state: 'open', title: 'B', branch: 'agent-b', diff: { additions: 12, deletions: 3 } })
})

test("what a press did goes in the run's log by whoever pressed it, the call's caller; a string that is no run's id, or no words, writes nothing", async () => {
  const noted: unknown[][] = []
  const host = (): ReturnType<typeof serverHost> => serverHost('/p', SETTINGS, { ...NO_RUNS, note: async (...args) => void noted.push(args) })
  await asCaller({ login: 'brillout', name: 'Rom', owner: false, owners: ['suleimansh'] }, () => host().note('r1', 'Branch pushed'))
  await host().note('r2', 'Merged into main')
  await host().note('../etc', 'Branch pushed')
  await host().note('r3', '  ')
  assert.deepEqual(noted, [['r1', { act: 'Branch pushed', by: { login: 'brillout', name: 'Rom' } }], ['r2', { act: 'Merged into main' }]], 'on a machine of one person, by nobody named')
})

test('a function is called with the host and the input, and whatever goes wrong answers an error; whether it reads or acts is its own word', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'module-host-'))
  try {
    const file = join(dir, 'server.mjs')
    await writeFile(
      file,
      `import { act, read } from ${JSON.stringify(import.meta.resolve('@openagt/ui/rpc'))}
export const echo = read(async (host, input) => ({ root: host.root, input }))
export const nothing = read(async () => undefined)
export const throws = read(async () => { throw new Error('broken read') })
export const hangs = read(() => new Promise(() => {}))
export const claim = act(async (host, input) => ({ claimed: input.id }))
export const keep = act(async (host, input) => ({ kept: input.data.length }), { maxInput: 64 * 1024 })
export const plain = async () => 'not wrapped'
export default { echo }`,
    )
    const host = serverHost('/p', SETTINGS, NO_RUNS)
    assert.deepEqual(await callModuleFunction(file, 'echo', host, { agentId: 'run-a', path: 'x' }), { ok: true, output: { root: '/p', input: { agentId: 'run-a', path: 'x' } } })
    assert.deepEqual(await callModuleFunction(file, 'claim', host, { id: 't1' }), { ok: true, output: { claimed: 't1' } })
    assert.deepEqual(await callModuleFunction(file, 'nothing', host, {}), { ok: true, output: null })
    assert.deepEqual(await callModuleFunction(file, 'throws', host, {}), { ok: false, error: 'broken read' })
    assert.deepEqual(await callModuleFunction(file, 'hangs', host, {}, { timeoutMs: 20 }), { ok: false, error: 'the call hangs took too long' })
    // Told of what changes something, once it is done, and of no read.
    let told = 0
    const changed = (): void => void told++
    await callModuleFunction(file, 'echo', host, {}, { changed })
    assert.equal(told, 0)
    await callModuleFunction(file, 'claim', host, { id: 't1' }, { changed })
    assert.equal(told, 1)
    // What the file exports beside its functions is none of them: a plain function, its default, a name off the prototype.
    for (const name of ['missing', 'plain', 'default', 'toString']) assert.deepEqual(await callModuleFunction(file, name, host, {}), { ok: false, error: `the module has no function ${name}` })
    assert.deepEqual(await callModuleFunction(file, 'echo', host, ['x']), { ok: false, error: 'a call takes an object' })
    assert.deepEqual(await callModuleFunction(file, 'echo', host, { big: 'x'.repeat(MAX_CALL_INPUT) }), { ok: false, error: 'the call input is too large' })
    // One that takes a payload says how large: more than any call takes, and no more than it says.
    assert.deepEqual(await callModuleFunction(file, 'keep', host, { data: 'x'.repeat(MAX_CALL_INPUT) }), { ok: true, output: { kept: MAX_CALL_INPUT } })
    assert.deepEqual(await callModuleFunction(file, 'keep', host, { data: 'x'.repeat(64 * 1024) }), { ok: false, error: 'the call input is too large' })

    const broken = join(dir, 'broken.mjs')
    await writeFile(broken, 'export const echo = ')
    assert.deepEqual(await callModuleFunction(broken, 'echo', host, {}), { ok: false, error: 'the module’s server part did not load' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a host passes the app's word on: what the modules on give a package, and a project added or removed told to every module", async () => {
  const told: string[] = []
  const project = { id: 'p', name: 'p', dir: '/p' }
  const host = computerHost({
    plugins: { ...fakePlugins({ greetings: { hello: () => 'hello' } }), settings: memorySettings() },
    lifecycle: {
      added: async added => void told.push(`added ${added.id}`),
      refusal: async () => 'An agent is working in this project.',
      removed: async (removed, { files }) => (told.push(`removed ${removed.id}${files ? ' with its files' : ''}`), { removed: ['.branches'], kept: [], failed: [] }),
    },
  }, NO_RUNS)
  assert.deepEqual((await host.plugins.on<{ greetings: { hello(): string } }>()).map(module => module.greetings?.hello()), ['hello'])
  await host.lifecycle.added(project)
  assert.equal(await host.lifecycle.refusal(project), 'An agent is working in this project.')
  assert.deepEqual(await host.lifecycle.removed(project, { files: true }), { removed: ['.branches'], kept: [], failed: [] })
  assert.deepEqual(told, ['added p', 'removed p with its files'])
})
