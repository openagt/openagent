import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { ProjectRef } from '@openagt/hooks'
import { fakeSessions } from './test-sessions.js'

// The fake sessions the dashboard's tests drive: what they were asked, the sessions they list, and their streams.

const P1: ProjectRef = { id: 'p1', name: 'shop', dir: '/work/shop' }
const P2: ProjectRef = { id: 'p2', name: 'blog', dir: '/work/blog' }

test('a session started streams the events emitted, before it is read and after, and its stream ends when the session does', async () => {
  const sessions = fakeSessions()
  const { id } = await sessions.start({ project: P1, prompt: 'fix the login', options: {} })
  sessions.emit(id, { kind: 'log', message: 'one' })
  const read: string[] = []
  const reading = (async () => {
    for await (const event of sessions.events({ id, project: P1 }, new AbortController().signal)) read.push(event.kind === 'log' ? event.message : event.kind)
  })()
  await new Promise(resolve => setImmediate(resolve))
  sessions.emit(id, { kind: 'log', message: 'two' })
  sessions.end(id, 'done')
  await reading
  assert.deepEqual(read, ['one', 'two'])
  const [run] = await sessions.list(P1)
  assert.equal(run?.status, 'done')
  assert.ok(run?.endedAt, 'an ended session says when')
})

test('sessions are listed newest first, one project at a time, or by id; a line reaches a working one, a stop ends it, a line to an ended one resumes it, and a delete takes it off the list', async () => {
  const sessions = fakeSessions()
  const a = await sessions.start({ project: P1, prompt: 'a', options: {} })
  const b = await sessions.start({ project: P2, prompt: 'b', options: {} })
  const c = await sessions.start({ prompt: 'c', options: {} })
  await sessions.start({ project: P1, prompt: 'd', options: {} })
  assert.deepEqual((await sessions.list(P1)).map(run => run.prompt), ['d', 'a'])
  assert.deepEqual((await sessions.list()).map(run => run.id), [c.id], 'with no project: the sessions with none')
  assert.deepEqual((await sessions.list(P1, { ids: [a.id] })).map(run => run.prompt), ['a'])
  assert.deepEqual(await sessions.list(P1, { ids: ['run-9'] }), [])
  const run = { id: a.id, project: P1 }
  await sessions.steer(run, { kind: 'message', text: 'the docs too' })
  await sessions.stop(run)
  assert.equal((await sessions.list(P1))[1]?.status, 'stopped')
  await sessions.steer(run, { kind: 'message', text: 'go on' })
  const again = (await sessions.list(P1))[1]
  assert.equal(again?.status, 'working')
  assert.equal(again?.endedAt, undefined, 'a session working again has not ended')
  assert.deepEqual(sessions.requests.map(request => request.prompt), ['a', 'b', 'c', 'd'])
  assert.deepEqual(sessions.steered, [{ id: a.id, line: { kind: 'message', text: 'the docs too' } }])
  assert.deepEqual(sessions.stopped, [{ id: a.id, force: false }])
  assert.deepEqual(sessions.resumed, [{ id: a.id, input: { text: 'go on' } }])
  await assert.rejects(sessions.delete(run), /still going/)
  sessions.end(a.id, 'done')
  await sessions.delete(run)
  assert.deepEqual((await sessions.list(P1)).map(run => run.prompt), ['d'])
  const stop = new AbortController()
  const reading = (async () => {
    const read: unknown[] = []
    for await (const event of sessions.events({ id: b.id, project: P2 }, stop.signal)) read.push(event)
    return read
  })()
  stop.abort()
  assert.deepEqual(await reading, [], 'a stream ends when its signal aborts')
  await assert.rejects(sessions.steer({ id: 'run-9' }, { kind: 'now' }), /No session run-9 here/)
})
