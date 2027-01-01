import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins, defineModule } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import { createApp } from './app.js'
import type { AppAttention, UiPlugin } from './plugin.js'
import { projectStateReader, readProjectState } from './project-state.js'
import { clearCache } from './dashboard/cache.js'

/** A distribution of one module that says `said` when asked about a project. */
function saying(said: AppAttention) {
  const app = createApp(createPlugins([{ module: defineModule<UiPlugin>({ name: 'github', ui: { attention: said } }) }], { store: memoryStore(), onError: () => {} }))
  return async () => app
}

test("a project's errors are what the modules on in it say needs setting up, its notes what they note of it, in their words; what waits on the person is neither", async () => {
  const asked: string[] = []
  const state = await readProjectState(
    { id: 'shop-1', path: '/work/shop' },
    {
      app: saying(({ project }) => {
        asked.push(`${project?.id} at ${project?.dir}`)
        return [
          { kind: 'setup', scope: 'project', id: 'unreachable', words: 'The remote is unreachable', detail: 'origin refused the push', since: '2026-11-20T10:00:00.000Z' },
          { kind: 'setup', scope: 'computer', words: 'No account to push as' },
          { kind: 'waiting', scope: 'session', session: 'r1', words: 'Needs answer' },
          { kind: 'note', scope: 'project', id: 'not-activated', words: 'Not activated' },
        ]
      }),
    },
  )
  assert.deepEqual(asked, ['shop-1 at /work/shop'])
  assert.deepEqual(state, {
    errors: [
      { id: 'github:unreachable', title: 'The remote is unreachable', message: 'origin refused the push', since: '2026-11-20T10:00:00.000Z' },
      { id: 'github:No account to push as', title: 'No account to push as' },
    ],
    notes: [{ id: 'github:not-activated', words: 'Not activated' }],
  })
  // A module that cannot answer says nothing, and the project's page still opens.
  const broken = await readProjectState({ id: 'shop-1', path: '/work/shop' }, { app: async () => Promise.reject(new Error('no distribution')) })
  assert.deepEqual(broken, { errors: [], notes: [] })
})

test("OpenAgent's reader answers from what it read last, and reads again in the background once that is half a minute old", async () => {
  clearCache()
  let reads = 0
  let words = 'The remote is unreachable'
  const reader = projectStateReader({ app: saying(() => (reads++, [{ kind: 'setup', scope: 'project', words }])) })
  const project = { id: 'p', path: '/work/cached' }
  assert.equal((await reader(project)).errors[0]?.title, 'The remote is unreachable')
  words = 'Something else'
  assert.equal((await reader(project)).errors[0]?.title, 'The remote is unreachable', 'within half a minute, the last read answers')
  assert.equal(reads, 1)
  clearCache()
})
