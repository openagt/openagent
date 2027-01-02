import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { memoryStore } from '@openagt/local-data/testing'
import { createPlugins, defineModule, type DistributionEntry } from '@openagt/plugins'
import type { AgentProvider } from '@openagt/agent-driver'
import { agentProvider, agentProviders } from './agents.js'
import { sessionsWith } from './engine/module.js'
import type { SessionPlugin } from './plugin.js'

// The agent providers a session can be on: those its distribution's modules bring, by their ids.

const agent = (id: string): AgentProvider => ({
  id,
  label: id,
  ready: async () => ({ problems: [], warnings: [] }),
  driver: () => {
    throw new Error('these tests run no agent')
  },
})

const giving = (name: string, ...agents: AgentProvider[]) => ({ module: defineModule<SessionPlugin>({ name, sessions: { agents } }) })
const pluginsOf = (...entries: DistributionEntry[]) => createPlugins(entries, { store: memoryStore() })

test("a session named no agent provider is on its distribution's first; one named, on that one; one the distribution has not is refused, naming the ones it has", async () => {
  const plugins = pluginsOf(giving('test-agents', agent('claude-code'), agent('codex')))
  assert.equal((await agentProvider(plugins, undefined)).id, 'claude-code')
  assert.equal((await agentProvider(plugins, 'codex')).id, 'codex')
  await assert.rejects(agentProvider(plugins, 'cursor'), /^Error: No agent provider is named cursor: the agent providers are claude-code and codex\.$/)
  await assert.rejects(agentProvider(pluginsOf(), undefined), /No agent provider was handed down to this process/)
})

test("sessions brings Claude Code and Codex, the first the one a session names none; a module gives another beside them, and a second one of an id is left out", async () => {
  const claude = agent('claude-code')
  const told = console.error
  const errors: unknown[] = []
  console.error = (...said: unknown[]) => void errors.push(said[0])
  try {
    const agents = await agentProviders(pluginsOf({ module: sessionsWith() }, giving('cursor', agent('cursor'), claude)))
    assert.deepEqual(agents.map(one => one.id), ['claude-code', 'codex', 'cursor'])
    assert.notEqual(agents[0], claude)
    assert.deepEqual(errors, ['cursor: sessions.agents failed'])
  } finally {
    console.error = told
  }
})
