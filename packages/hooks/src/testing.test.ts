import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { projectScope } from '@openagt/local-data'
import type { ProjectRef } from './project.js'
import { fakeHost, memoryStore } from './testing.js'

const P1: ProjectRef = { id: 'p1', name: 'shop', dir: '/work/shop' }
const P2: ProjectRef = { id: 'p2', name: 'blog', dir: '/work/blog' }

// The fake host a module's tests drive: what it was asked, the runs it lists, and their streams.

test('a run started streams the events emitted, before it is read and after, and its stream ends when the run does', async () => {
  const host = fakeHost()
  const { id } = await host.start({ project: P1, prompt: 'fix the login', options: {} })
  host.emit(id, { kind: 'log', message: 'one' })
  const read: string[] = []
  const reading = (async () => {
    for await (const event of host.events({ id, project: P1 }, new AbortController().signal)) read.push(event.kind === 'log' ? event.message : event.kind)
  })()
  await new Promise(resolve => setImmediate(resolve))
  host.emit(id, { kind: 'log', message: 'two' })
  host.end(id, 'done')
  await reading
  assert.deepEqual(read, ['one', 'two'])
  const [run] = await host.list(P1)
  assert.equal(run?.status, 'done')
  assert.ok(run?.endedAt, 'an ended run says when')
})

test('runs are listed newest first, one project at a time; a line reaches a working run, a stop ends it, and a line to an ended run resumes it', async () => {
  const host = fakeHost({ id: 'here', label: 'This computer' })
  const a = await host.start({ project: P1, prompt: 'a', options: {} })
  const b = await host.start({ project: P2, prompt: 'b', options: {} })
  const c = await host.start({ prompt: 'c', options: {} })
  const d = await host.start({ project: P1, prompt: 'd', options: {} })
  assert.deepEqual((await host.list(P1)).map(run => run.prompt), ['d', 'a'])
  assert.deepEqual((await host.list()).map(run => run.id), [c.id], 'with no project: the sessions with none')
  const run = { id: a.id, project: P1 }
  await host.steer(run, { kind: 'message', text: 'the docs too' })
  await host.stop(run)
  assert.equal((await host.list(P1))[1]?.status, 'stopped')
  await host.steer(run, { kind: 'message', text: 'go on' })
  const again = (await host.list(P1))[1]
  assert.equal(again?.status, 'working')
  assert.equal(again?.endedAt, undefined, 'a run working again has not ended')
  await host.resume({ id: d.id, project: P1 }, { answer: 'Left' })
  assert.deepEqual(host.requests.map(request => request.prompt), ['a', 'b', 'c', 'd'])
  assert.deepEqual(host.steered, [{ id: a.id, line: { kind: 'message', text: 'the docs too' } }])
  assert.deepEqual(host.stopped, [{ id: a.id, force: false }])
  assert.deepEqual(host.resumed, [{ id: a.id, input: { text: 'go on' } }, { id: d.id, input: { answer: 'Left' } }])
  const stop = new AbortController()
  const reading = (async () => {
    const read: unknown[] = []
    for await (const event of host.events({ id: b.id, project: P2 }, stop.signal)) read.push(event)
    return read
  })()
  stop.abort()
  assert.deepEqual(await reading, [], 'a stream ends when its signal aborts')
  await assert.rejects(host.steer({ id: 'run-9' }, { kind: 'now' }), /No run run-9 here/)
})

test('a run the host started is listed by its id alone; a run it never started is not', async () => {
  const host = fakeHost()
  await host.start({ project: P1, prompt: 'tidy', options: {} })
  const { id } = await host.start({ project: P1, prompt: 'fix the login', options: {} })
  assert.deepEqual((await host.list(P1, { ids: [id] })).map(run => run.prompt), ['fix the login'])
  assert.deepEqual(await host.list(P1, { ids: ['run-9'] }), [])
})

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
