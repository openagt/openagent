import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { projectScope } from '@openagt/local-data'
import type { ProjectRef } from './project.js'
import { memoryStore } from './testing.js'

const P1: ProjectRef = { id: 'p1', name: 'shop', dir: '/work/shop' }
const P2: ProjectRef = { id: 'p2', name: 'blog', dir: '/work/blog' }

// The store kept in memory: it answers as the one on this computer does.

test('the memory store: saves several files at once, removes with null, lists under a folder and tells its watchers', async () => {
  const store = memoryStore()
  const scope = projectScope(P1)
  const changed: string[] = []
  const stop = store.watch(scope, 'runs', path => changed.push(path))
  await store.save(scope, { 'runs/1.json': '{"id":"1"}', 'runs/2.json': '{"id":"2"}', 'tickets/a.md': '# A' })
  await store.save(scope, { 'runs/2.json': null })
  assert.deepEqual(await store.list(scope, 'runs'), ['runs/1.json'])
  assert.deepEqual(await store.list(scope, ''), ['runs/1.json', 'tickets/a.md'])
  assert.equal(await store.read(scope, 'runs/2.json'), undefined)
  assert.deepEqual(changed, ['runs/1.json', 'runs/2.json', 'runs/2.json'], 'the ticket is not under runs')
  stop()
  await store.save(scope, { 'runs/3.json': '{}' })
  assert.equal(changed.length, 3, 'a watcher that stopped hears nothing more')
  assert.deepEqual(
    store.saves.map(save => save.paths),
    [['runs/1.json', 'runs/2.json', 'tickets/a.md'], ['runs/2.json'], ['runs/3.json']],
  )
  assert.deepEqual(await store.list(projectScope(P2), ''), [], 'each scope has its own files')
  await assert.rejects(store.read(scope, '../p2/a.json'), /is no path in a store/)
})

test('a save made from the files as they are, and nothing saved when it throws', async () => {
  const store = memoryStore()
  const scope = projectScope(P1)
  await store.save(scope, { 'tickets/a.md': '# A', 'tickets/b.md': '# B', 'tickets/b.lock.md': 'CLAIMED: run-1\n' })
  let claimed: string[] = []
  await store.save(
    scope,
    async files => {
      const tickets = (await files.list('tickets')).filter(path => !path.endsWith('.lock.md'))
      const free: string[] = []
      for (const ticket of tickets) if ((await files.read(ticket.replace(/\.md$/, '.lock.md'))) === undefined) free.push(ticket)
      claimed = free
      return Object.fromEntries(free.map(ticket => [ticket.replace(/\.md$/, '.lock.md'), 'CLAIMED: run-2\n']))
    },
  )
  assert.deepEqual(claimed, ['tickets/a.md'])
  assert.equal(await store.read(scope, 'tickets/a.lock.md'), 'CLAIMED: run-2\n')
  await assert.rejects(
    store.save(scope, () => {
      throw new Error('run-1 holds tickets/b.md')
    }),
    /run-1 holds tickets\/b.md/,
  )
  assert.equal(store.saves.length, 2, 'an update that threw saves nothing')
  await assert.rejects(store.save(scope, () => ({ '../x': 'y' })), /is no path in a store/)
})
