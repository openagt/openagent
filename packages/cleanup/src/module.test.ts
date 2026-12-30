import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fakeRun } from '@openagt/sessions/testing'
import { changeHistory } from './history.js'
import cleanup from './module.js'

test('cleanup is a plugin kept per computer', () => {
  assert.deepEqual([cleanup.name, cleanup.plugin?.scope, cleanup.plugin?.label], ['cleanup', 'computer', 'Cleanup'])
})

test('a session that goes on in a folder cleaned since is told so, once; a new one is told nothing', async () => {
  await changeHistory(history => ({ ...history, untold: { 'run-1': { at: '2026-12-20T00:00:00.000Z', what: 'rebuildable' } } }))
  const fresh = fakeRun({ id: 'run-1' })
  await cleanup.sessions?.beforeAgent?.(fresh)
  assert.deepEqual(fresh.context, [])
  const resume = { resume: {} } as unknown as Partial<Parameters<typeof fakeRun>[0]>
  const again = fakeRun({ id: 'run-1', ...resume })
  await cleanup.sessions?.beforeAgent?.(again)
  assert.equal(again.context.length, 1)
  assert.match(again.context[0]!.text, /deleted node_modules and build folders/)
  const third = fakeRun({ id: 'run-1', ...resume })
  await cleanup.sessions?.beforeAgent?.(third)
  assert.deepEqual(third.context, [])
})
