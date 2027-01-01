import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionMeta } from '../rows/row.js'
import { moduleSessions } from './module-sessions.js'

const session = (id: string, startedAt: string, more: Partial<SessionMeta> = {}): SessionMeta => ({ id, status: 'done', startedAt, updatedAt: startedAt, cwd: `/work/${id}`, ...more }) as SessionMeta

const SESSIONS = [
  session('old', '2026-08-01T10:00:00.000Z', { intent: 'an old ask', branch: 'agent-old', runner: 'claude', codingAgentSessionId: 's1' } as Partial<SessionMeta>),
  session('holder', '2026-09-01T10:00:00.000Z', { status: 'waiting', host: 'macbook' }),
  session('recent', '2026-10-20T10:00:00.000Z', { person: 'ada@example.com', cost: 1.5 }),
  session('newest', '2026-10-21T10:00:00.000Z'),
]

test('a module is sent only the sessions it asked for, each in the fields a module reads', () => {
  assert.deepEqual(
    moduleSessions(SESSIONS).map(session => session.id),
    ['old', 'holder', 'recent', 'newest'],
    'nothing asked: every session',
  )
  assert.deepEqual(moduleSessions(SESSIONS, { ids: ['holder', 'gone'] }), [{ id: 'holder', status: 'waiting', startedAt: '2026-09-01T10:00:00.000Z' }])
  assert.deepEqual(moduleSessions(SESSIONS, { ids: ['recent'] }), [{ id: 'recent', status: 'done', startedAt: '2026-10-20T10:00:00.000Z', person: 'ada@example.com', cost: 1.5 }])
  // The record's own fields (its checkout, its session, its runner) are no module's.
  assert.deepEqual(moduleSessions(SESSIONS, { ids: ['old'] }), [{ id: 'old', status: 'done', startedAt: '2026-08-01T10:00:00.000Z', name: 'agent-old', ask: 'an old ask' }])
})

test("a session's pull request reaches a module with how the git host last said it stands, so a merged session reads as the sidebar's", () => {
  const pr = { number: 48, url: 'https://example.com/pull/48' }
  assert.deepEqual(moduleSessions([session('merged', '2026-10-20T10:00:00.000Z', { pr, prState: 'merged' })])[0]!.pr, { ...pr, state: 'merged' })
  assert.deepEqual(moduleSessions([session('unread', '2026-10-20T10:00:00.000Z', { pr })])[0]!.pr, pr, 'not read yet: no state')
})

test("every pull request of a session reaches a module, as its row in the sidebar marks them: the earlier ones, its own, its copies'", () => {
  const own = { number: 2521, url: 'https://github.com/o/r/pull/2521' }
  const earlier = { number: 2518, url: 'https://github.com/o/r/pull/2518', state: 'merged' as const }
  const copy = { repo: 'site', number: 4, url: 'https://github.com/o/site/pull/4', state: 'open' as const }
  const [two] = moduleSessions([session('two', '2026-12-06T02:39:14.231Z', { pr: own, prState: 'open', earlierPrs: [earlier, { ...own }], copyPrs: [copy] })])
  assert.deepEqual(two!.prs, [earlier, { ...own, state: 'open' }, copy], 'each once: the one its record names is not an earlier one too')
  assert.equal(moduleSessions([session('none', '2026-12-06T02:39:14.231Z')])[0]!.prs, undefined)
})


test("a session with no project, listed under a project it has a copy of, is said to be the sessions': it opens there", () => {
  const [listed, own] = moduleSessions([session('listed', '2026-11-24T00:00:00.000Z', { under: [{ id: 'blog-1', name: 'blog' }] }), session('own', '2026-11-24T00:00:00.000Z')])
  assert.deepEqual([listed!.in, own!.in], ['session', undefined])
})
