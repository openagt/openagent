import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PICKED_AGENT } from '@openagt/hooks'
import { memorySettings } from '@openagt/hooks/testing'
import { pickedAgent, saveAgentPick } from './agent-picks.js'

test("the context cap is saved with the launcher's pick, kept across a switch of coding agent, and read back; one that is no cap is not kept", async () => {
  const settings = memorySettings()
  await saveAgentPick(settings, { driver: 'claude-code', model: 'opus', effort: 'high', context: 'full' })
  assert.deepEqual(await pickedAgent(settings), { driver: 'claude-code', model: 'opus', effort: 'high', context: 'full' })
  // The cap is no agent's own: switching to Codex keeps it, with Codex's own model, and switching back too.
  assert.deepEqual(await saveAgentPick(settings, { driver: 'codex', restore: true }), { driver: 'codex', context: 'full' })
  await saveAgentPick(settings, { driver: 'codex', model: 'gpt-5.6', context: 'full' })
  assert.deepEqual(await saveAgentPick(settings, { driver: 'claude-code', restore: true }), { driver: 'claude-code', model: 'opus', effort: 'high', context: 'full' })
  assert.deepEqual(await saveAgentPick(settings, { driver: 'codex', restore: true }), { driver: 'codex', model: 'gpt-5.6', context: 'full' })
  await saveAgentPick(settings, { driver: 'claude-code', model: 'opus', context: 500_000 })
  assert.equal((await pickedAgent(settings)).context, 500_000)
  assert.equal(PICKED_AGENT.parse({ driver: 'codex', context: 99_999 })?.context, undefined, 'under the least cap')
  assert.equal(PICKED_AGENT.parse({ driver: 'codex', context: 'half' })?.context, undefined)
})
