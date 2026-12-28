import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onCodingAgents } from './agents.js'
import { provideTestContext, testHost } from './test-context.js'

// A coding agent as every page shows it: its name and mark are its own, its models this computer's host's.

test("each coding agent is said with the models this computer's host lists for it, or why it lists none", async () => {
  const opus = [{ id: 'opus', name: 'Opus 5.5' }]
  const missing = Object.assign(new Error('`codex` could not start: spawn codex ENOENT'), { code: 'ENOENT' })
  provideTestContext({ host: { ...testHost(), models: async agent => (agent === 'claude-code' ? opus : Promise.reject(missing)) } })
  assert.deepEqual((await onCodingAgents()).map(({ id, label, models }) => ({ id, label, models })), [
    { id: 'claude-code', label: 'Claude Code', models: { models: opus } },
    { id: 'codex', label: 'Codex', models: { models: [], error: missing.message, missing: true } },
  ])
  const { models: _models, ...listsNone } = testHost()
  provideTestContext({ host: listsNone })
  assert.deepEqual((await onCodingAgents())[0]?.models, { models: [], error: 'this computer lists no models' })
})
