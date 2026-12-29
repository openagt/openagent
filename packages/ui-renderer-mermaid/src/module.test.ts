import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import mermaid from './module.js'

test("a plugin kept per person: off until the person's row is on", async () => {
  assert.equal(mermaid.plugin?.scope, 'person')
  const plugins = createPlugins([{ module: mermaid }], { store: memoryStore() })
  assert.deepEqual((await plugins.on()).map(module => module.name), [])
  await plugins.setEnabled('ui-renderer-mermaid', true)
  assert.deepEqual((await plugins.on()).map(module => module.name), ['ui-renderer-mermaid'])
})
