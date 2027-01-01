import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { computerRpcHost } from '../testing.js'
import { fakePlugins, memorySettings } from '@openagt/plugins/testing'
import { callModuleFunction, computerHost, serverHost, MAX_CALL_INPUT, type AppOfHost, type ServerHostDeps } from './module-host.js'
import { asCaller } from '../team/caller.js'

/** The app a host is made of in a test: settings in memory, no module that gives anything, and a lifecycle that tells nobody. */
const SETTINGS: AppOfHost = { plugins: fakePlugins(), lifecycle: computerRpcHost().lifecycle }

/** A project a call is in. */
const PROJECT: ServerHostDeps = {
  projects: async () => [{ id: 'p', name: 'p', dir: '/p' }],
  project: async () => ({ id: 'p', name: 'p', dir: '/p' }),
}

test('a function is given the project it is called in, as its caller reads it, and none in a session with no project', async () => {
  assert.deepEqual(await serverHost('/p', SETTINGS, PROJECT).project(), { id: 'p', name: 'p', dir: '/p' })
  assert.equal(await serverHost('/sessions', SETTINGS, { ...PROJECT, project: async () => undefined }).project(), undefined)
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
export const stuck = act(() => new Promise(() => {}))
export const claim = act(async (host, input) => ({ claimed: input.id }))
export const keep = act(async (host, input) => ({ kept: input.data.length }), { maxInput: 64 * 1024 })
export const plain = async () => 'not wrapped'
export default { echo }`,
    )
    const host = serverHost('/p', SETTINGS, PROJECT)
    assert.deepEqual(await callModuleFunction(file, 'echo', host, { sessionId: 'session-a', path: 'x' }), { ok: true, output: { root: '/p', input: { sessionId: 'session-a', path: 'x' } } })
    assert.deepEqual(await callModuleFunction(file, 'claim', host, { id: 't1' }), { ok: true, output: { claimed: 't1' } })
    assert.deepEqual(await callModuleFunction(file, 'nothing', host, {}), { ok: true, output: null })
    assert.deepEqual(await callModuleFunction(file, 'throws', host, {}), { ok: false, error: 'broken read' })
    assert.deepEqual(await callModuleFunction(file, 'hangs', host, {}, { timeoutMs: 20 }), { ok: false, error: 'OpenAgent’s answer took too long' })
    // What changes something goes on all the same, and may still be done.
    assert.deepEqual(await callModuleFunction(file, 'stuck', host, {}, { timeoutMs: 20 }), { ok: false, error: 'It may still be under way: OpenAgent’s answer took too long' })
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
    assert.deepEqual(await callModuleFunction(file, 'echo', host, { big: 'x'.repeat(MAX_CALL_INPUT) }), { ok: false, error: 'this is too large to send' })
    // One that takes a payload says how large: more than any call takes, and no more than it says.
    assert.deepEqual(await callModuleFunction(file, 'keep', host, { data: 'x'.repeat(MAX_CALL_INPUT) }), { ok: true, output: { kept: MAX_CALL_INPUT } })
    assert.deepEqual(await callModuleFunction(file, 'keep', host, { data: 'x'.repeat(64 * 1024) }), { ok: false, error: 'this is too large to send' })

    const broken = join(dir, 'broken.mjs')
    await writeFile(broken, 'export const echo = ')
    assert.deepEqual(await callModuleFunction(broken, 'echo', host, {}), { ok: false, error: 'This part of OpenAgent did not load. Restart OpenAgent to try again.' })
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
  }, PROJECT)
  assert.deepEqual((await host.plugins.on<{ greetings: { hello(): string } }>()).map(module => module.greetings?.hello()), ['hello'])
  await host.lifecycle.added(project)
  assert.equal(await host.lifecycle.refusal(project), 'An agent is working in this project.')
  assert.deepEqual(await host.lifecycle.removed(project, { files: true }), { removed: ['.branches'], kept: [], failed: [] })
  assert.deepEqual(told, ['added p', 'removed p with its files'])
})
