import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionSummary } from '../session-summary.js'
import { pluginsWithSessions, sessionSummary } from '../testing.js'
import type { ProjectRef } from '@openagt/plugins'
import type { AppChange } from '@openagt/ui/plugin'
import { fakeApp } from '@openagt/ui/testing'
import { SessionsWatch, type WatchPace } from './sessions-watch.js'

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 5))
  assert.ok(done(), 'it never happened')
}
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 40))

const SHOP: ProjectRef = { id: 'shop', name: 'shop', dir: '/shop' }

/** An app whose sessions a test changes, by project id (`session` for the ones with no project), the reads of them, and what the watch told. */
function world(pace: WatchPace = { lookEveryMs: 5 }) {
  const sessions = new Map<string, SessionSummary[]>()
  const projects = [SHOP]
  const told: AppChange[] = []
  let reads = 0
  const app = fakeApp({
    projects: async () => projects,
    changed: change => void told.push(change),
    plugins: pluginsWithSessions({ list: async project => (reads++, sessions.get(project?.id ?? 'session') ?? []) }),
  })
  const watch = new SessionsWatch(pace)
  return { sessions, projects, told, reads: () => reads, watch, watching: () => watch.watching(app) }
}

const working = (more: Partial<SessionSummary> = {}): SessionSummary[] => [sessionSummary({ id: '01', status: 'working', ...more })]

test('a page is told when a session changes what a list shows of it, and not when its card only moved on', async () => {
  const { sessions, told, watch, watching } = world()
  sessions.set('shop', working())
  watching()
  await settle()
  assert.equal(told.length, 0)
  // Another step: the card is written again, with a higher cost, and says nothing new to a list.
  sessions.set('shop', working({ cost: 0.2 }))
  await settle()
  assert.equal(told.length, 0)
  // The session waits on the person: told. Then named, then ended.
  sessions.set('shop', working({ status: 'waiting' }))
  await until(() => told.length === 1)
  sessions.set('shop', working({ status: 'waiting', title: 'Fix the login' }))
  await until(() => told.length === 2)
  sessions.set('shop', working({ status: 'done', title: 'Fix the login', endedAt: '2026-10-26T10:05:00.000Z' }))
  await until(() => told.length === 3)
  // One with no project is told of as theirs.
  sessions.set('session', working())
  await until(() => told.length === 4)
  assert.deepEqual(told.map(change => change.kind === 'sessions' && change.projectId), ['shop', 'shop', 'shop', 'session'])
  watch.end()
})

test("a page is told of a session's first context reading at once, and then as it fills by a step, not at each model call", async () => {
  const { sessions, told, watch, watching } = world()
  sessions.set('shop', working())
  watching()
  await settle()
  sessions.set('shop', working({ contextTokens: 18_200 }))
  await until(() => told.length === 1)
  // A few hundred tokens more: nothing a person sees move.
  sessions.set('shop', working({ contextTokens: 18_900 }))
  await settle()
  assert.equal(told.length, 1)
  sessions.set('shop', working({ contextTokens: 26_400 }))
  await until(() => told.length === 2)
  watch.end()
})

test('a session started here is seen at once: its project is read again when asked to look', async () => {
  const { sessions, told, reads, watch, watching } = world({ lookEveryMs: 60_000 })
  const page = watching()
  await until(() => reads() === 2)
  await settle()
  sessions.set('shop', working())
  await settle()
  assert.equal(told.length, 0, 'not read again before its time')
  page.look('shop')
  await until(() => told.length === 1)
  page.look('no-such-project')
  watch.end()
})

test('a project added to the list is watched too, and one removed from it no more', async () => {
  const { sessions, told, projects, watch, watching } = world({ lookEveryMs: 5, projectsEveryMs: 10 })
  watching()
  await settle()
  projects.splice(0, 1, { id: 'site', name: 'site', dir: '/site' })
  await settle()
  sessions.set('shop', working())
  sessions.set('site', working())
  await until(() => told.length === 1)
  await settle()
  assert.deepEqual(told, [{ kind: 'sessions', projectId: 'site' }])
  watch.end()
})

test('with no page open the sessions are read a while more, then not at all; a page back meanwhile is told what changed between', async () => {
  const { sessions, told, reads, watch, watching } = world({ lookEveryMs: 5, lingerMs: 150 })
  sessions.set('shop', working())
  const page = watching()
  const other = watching()
  await settle()
  page.stop()
  page.stop()
  await new Promise(resolve => setTimeout(resolve, 200))
  const still = reads()
  await until(() => reads() > still)
  other.stop()
  const back = watching()
  sessions.set('shop', working({ status: 'done' }))
  await until(() => told.length === 1)
  back.stop()
  await new Promise(resolve => setTimeout(resolve, 200))
  const stoppedAt = reads()
  await settle()
  assert.equal(reads(), stoppedAt)
  watch.end()
})
