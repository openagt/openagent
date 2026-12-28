import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineModule, DISTRIBUTION_ENV } from '@openagt/hooks'
import type { RunAgent } from '@openagt/agent-driver'
import { codingAgent, codingAgents } from './agents.js'
import { sessionsWith } from './engine/module.js'
import type { SessionPlugin } from './plugin.js'

// The coding agents a run can be on: those its distribution's modules bring, by their ids.

const agent = (id: string): RunAgent => ({
  id,
  label: id,
  ready: async () => ({ problems: [], warnings: [] }),
  driver: () => {
    throw new Error('these tests run no agent')
  },
})

const giving = (name: string, ...agents: RunAgent[]) => ({ module: defineModule<SessionPlugin>({ name, hooks: {}, sessions: { agents } }) })

test("a run named no coding agent is on its distribution's first; one named, on that one; one the distribution has not is refused, naming the ones it has", async () => {
  const modules = [giving('test-agents', agent('claude-code'), agent('codex'))]
  assert.equal((await codingAgent(undefined, modules)).id, 'claude-code')
  assert.equal((await codingAgent('codex', modules)).id, 'codex')
  await assert.rejects(codingAgent('cursor', modules), /^Error: No coding agent is named cursor: the coding agents are claude-code and codex\.$/)
  await assert.rejects(codingAgent(undefined, []), /No coding agent was handed down to this process/)
})

test("sessions brings Claude Code and Codex, the first the one a run names none; a module gives another beside them, and a second one of an id is left out", async () => {
  const claude = agent('claude-code')
  const told = console.error
  const errors: unknown[] = []
  console.error = (...said: unknown[]) => void errors.push(said[0])
  try {
    const agents = await codingAgents([{ module: sessionsWith() }, giving('cursor', agent('cursor'), claude)])
    assert.deepEqual(agents.map(one => one.id), ['claude-code', 'codex', 'cursor'])
    assert.notEqual(agents[0], claude)
    assert.deepEqual(errors, ['cursor: sessions.agents failed'])
  } finally {
    console.error = told
  }
})

test('with no modules given, the agents are those of the distribution handed down to this process, read once for each file, and none where none was', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agents-'))
  const before = process.env[DISTRIBUTION_ENV]
  try {
    delete process.env[DISTRIBUTION_ENV]
    assert.deepEqual(await codingAgents(), [])
    const file = join(dir, 'distribution.mjs')
    await writeFile(
      file,
      [
        "const agent = id => ({ id, label: id, ready: async () => ({ problems: [], warnings: [] }), driver: () => { throw new Error('these tests run no agent') } })",
        "export default [{ module: { name: 'test-agents', hooks: {}, sessions: { agents: [agent('claude-code'), agent('codex')] } } }]",
        '',
      ].join('\n'),
    )
    process.env[DISTRIBUTION_ENV] = file
    assert.deepEqual((await codingAgents()).map(one => one.id), ['claude-code', 'codex'])
    assert.equal(await codingAgents(), await codingAgents(), 'the same answer, not read again')
  } finally {
    if (before === undefined) delete process.env[DISTRIBUTION_ENV]
    else process.env[DISTRIBUTION_ENV] = before
    await rm(dir, { recursive: true, force: true })
  }
})
