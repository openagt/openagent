import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { givenAgent } from './given.js'

test("a message's model and effort are a pick only as ids the agent providers name them: anything else goes on no command line", () => {
  const said = (slice: Record<string, unknown>) => givenAgent({ kind: 'message', text: 'go', options: { 'agent-driver': slice } })
  assert.deepEqual(said({ model: 'claude-opus-5-5[1m]', effort: 'xhigh' }), { model: 'claude-opus-5-5[1m]', effort: 'xhigh' })
  assert.deepEqual(said({ model: ' gpt-6-sol ' }), { model: 'gpt-6-sol' })
  assert.equal(said({ model: '--dangerously-skip-permissions' }), undefined)
  assert.equal(said({ model: 'opus; rm -rf ~' }), undefined)
  assert.deepEqual(said({ model: 'opus', effort: 'high"\nfeatures.x=true' }), { model: 'opus' })
  assert.equal(said({ model: 7, effort: '' }), undefined)
  assert.equal(said({ context: 200_000 }), undefined)
})
