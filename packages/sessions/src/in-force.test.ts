import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { AgentSaved, DriverModel } from '@openagt/agent-driver'
import { inForce } from './in-force.js'
import { agentDefaults, startsOn } from './starts-on.js'
import { testAgent } from './engine/run-test-support.js'

// What a run is on where nothing is picked, and what a pick leaves to it.

const PERSONAL = { memory: true, connectors: true, skills: true }
const LEVELS = [{ id: 'low' }, { id: 'medium' }, { id: 'high' }]
const MODELS: DriverModel[] = [
  { id: 'fable', name: 'Fable 5.2', resolvedId: 'claude-fable-5-2', efforts: LEVELS, defaultEffort: 'medium' },
  { id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5', efforts: LEVELS, defaultEffort: 'medium', recommended: true },
  { id: 'claude-haiku-4-5', name: 'Haiku 4.5' },
]
const agent = (models: () => Promise<DriverModel[]>, saved?: AgentSaved) => ({ ...testAgent('claude-code', { models }), ...(saved ? { saved: async () => saved } : {}) })
const read = (saved?: AgentSaved, models = MODELS) => agentDefaults(agent(async () => models, saved), { personal: PERSONAL })

test('with no settings, the model is the recommended one, else the first listed, each model at its own level', async () => {
  assert.deepEqual(await read(), { model: 'opus', efforts: { fable: 'medium', opus: 'medium' } })
  assert.equal((await read(undefined, MODELS.slice(0, 1))).model, 'fable')
})

test("what the agent's settings name goes first: the model by any of its ids, a model it does not list too, and the level of each model, one the model does not take passed over", async () => {
  const saved = (model: string, level: (id: string) => string | undefined = () => undefined): AgentSaved => ({ model, effort: level })
  assert.equal((await read(saved('claude-fable-5-2'))).model, 'fable')
  assert.equal((await read(saved('opusplan'))).model, 'opusplan')
  assert.deepEqual((await read({ effort: id => (id === 'claude-opus-5-5' ? 'high' : 'ultra') })).efforts, { fable: 'medium', opus: 'high' })
})

test('an agent that cannot list its models says only what its settings name', async () => {
  const broken = agent(async () => Promise.reject(new Error('not logged in')))
  assert.deepEqual(await agentDefaults(broken, { personal: PERSONAL }), { efforts: {} })
})

test('a pick wins over them, and a model picked alone runs at its own level', async () => {
  const defaults = await read({ effort: id => (id === 'claude-fable-5-2' ? 'high' : undefined) })
  assert.deepEqual(inForce({}, defaults), { model: 'opus', effort: 'medium' })
  assert.deepEqual(inForce({ model: 'fable' }, defaults), { model: 'fable', effort: 'high' })
  assert.deepEqual(inForce({ effort: 'low' }, defaults), { model: 'opus', effort: 'low' })
  assert.deepEqual(inForce({ model: 'claude-haiku-4-5' }, defaults), { model: 'claude-haiku-4-5' })
})

test("a start is on what is picked, and for the rest on what the agent runs by itself; an agent that does not answer in time leaves the picks as they are", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'in-force-'))
  try {
    const claude = agent(async () => MODELS)
    assert.deepEqual(await startsOn(claude, {}, dir), { model: 'opus', effort: 'medium' })
    assert.deepEqual(await startsOn(claude, { model: 'fable' }, dir), { model: 'fable', effort: 'medium' })
    // Both picked: the agent is not asked.
    const unasked = agent(async () => Promise.reject(new Error('asked')))
    assert.deepEqual(await startsOn(unasked, { model: 'fable', effort: 'low' }, dir), { model: 'fable', effort: 'low' })
    // Slower than the wait, and pending on a timer of its own: the wait's timer keeps no process alive.
    const slow = agent(() => new Promise<DriverModel[]>(resolve => setTimeout(() => resolve(MODELS), 500)))
    assert.deepEqual(await startsOn(slow, { effort: 'low' }, dir, undefined, 20), { effort: 'low' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
