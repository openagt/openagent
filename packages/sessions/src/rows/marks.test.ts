import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { markOtherHost, withPrStates } from './marks.js'
import type { SessionMeta } from './row.js'

test('a session another computer\'s OpenAgent started is handed to the dashboard as from another computer (#1648)', () => {
  const session = (host?: string): SessionMeta => ({ status: 'done', id: 'r', startedAt: '', updatedAt: '', ...(host ? { host } : {}) }) as SessionMeta
  assert.equal(markOtherHost(session('rom-thinkpad-x280'), 'suleiman-mbp').otherHost, true)
  assert.equal(markOtherHost(session('suleiman-mbp'), 'suleiman-mbp').otherHost, undefined)
  // A record from before the host field was written says nothing about where it ran.
  assert.equal(markOtherHost(session(), 'suleiman-mbp').otherHost, undefined)
})

test('each session with a pull request is marked with how it stands and its title, as its module last read it; one with no request, or one no module read, is left as it was', () => {
  const session = (id: string, pr?: number): SessionMeta => ({ id, status: 'done', startedAt: '2026-10-18T13:00:00.000Z', promptedAt: '2026-10-18T13:00:00.000Z', updatedAt: '2026-10-18T13:00:00.000Z', ...(pr !== undefined ? { pr: { number: pr, url: `https://example.com/pull/${pr}` } } : {}) })
  const read = new Map([['https://example.com/pull/7', { state: 'merged' as const, title: 'Dark mode' }], ['https://example.com/pull/8', { state: 'draft' as const, title: 'Login page' }]])
  const states = { get: (url: string) => read.get(url) }
  const marked = withPrStates([session('a', 7), session('b', 8), session('c'), session('d', 99)], states)
  assert.deepEqual(marked.map(session => [session.id, session.prState, session.prTitle]), [['a', 'merged', 'Dark mode'], ['b', 'draft', 'Login page'], ['c', undefined, undefined], ['d', undefined, undefined]])
  assert.ok(!('prState' in marked[2]!) && !('prState' in marked[3]!))
  // The requests a session opened before its last one are marked the same way.
  const [moved] = withPrStates([{ ...session('f', 8), earlierPrs: [{ number: 7, url: 'https://example.com/pull/7' }, { number: 99, url: 'https://example.com/pull/99' }] }], states)
  assert.deepEqual(moved!.earlierPrs, [{ number: 7, url: 'https://example.com/pull/7', state: 'merged', title: 'Dark mode' }, { number: 99, url: 'https://example.com/pull/99' }])
  // And the requests of its copies of other repositories.
  const [copied] = withPrStates([{ ...session('g'), copyPrs: [{ repo: 'site', number: 8, url: 'https://example.com/pull/8' }] }], states)
  assert.deepEqual(copied!.copyPrs, [{ repo: 'site', number: 8, url: 'https://example.com/pull/8', state: 'draft', title: 'Login page' }])
})

test("a working session's row has the requests read as its own before its record names them: the one on its branch is its request, the others its earlier ones; a request its record names is not said twice", () => {
  const url = (number: number) => `https://example.com/pull/${number}`
  const working: SessionMeta = { id: 'w', status: 'running', startedAt: '2026-12-05T21:38:42.875Z', promptedAt: '2026-12-05T21:38:42.875Z', updatedAt: '2026-12-05T21:38:42.875Z', branch: 'agent-session-many-prs' }
  const read = new Map([[url(2511), { state: 'open' as const, title: 'Every pull request a session opens shows on its page' }], [url(2508), { state: 'merged' as const }]])
  const ofSession = (id: string) =>
    id === 'w'
      ? [
          { number: 2511, url: url(2511), branch: 'agent-session-many-prs' },
          { number: 2508, url: url(2508), branch: 'agent-merged-pr-leaves-queue' },
        ]
      : []
  const states = { get: (one: string) => read.get(one), ofSession }
  const [marked, other] = withPrStates([working, { ...working, id: 'x' }], states)
  assert.deepEqual([marked!.pr, marked!.prState, marked!.prTitle, marked!.earlierPrs], [{ number: 2511, url: url(2511) }, 'open', 'Every pull request a session opens shows on its page', [{ number: 2508, url: url(2508), state: 'merged' }]])
  assert.deepEqual(other, { ...working, id: 'x' }, "another session's row is left as it was")
  // Once it ended, its record names them: each is said once.
  const [ended] = withPrStates([{ ...working, status: 'done', pr: { number: 2511, url: url(2511) }, earlierPrs: [{ number: 2508, url: url(2508) }] }], states)
  assert.deepEqual([ended!.pr, ended!.earlierPrs], [{ number: 2511, url: url(2511) }, [{ number: 2508, url: url(2508), state: 'merged' }]])
})

test("each of a session's requests is marked with its own lines added and taken out, as its git host counted its diff, and an earlier one or a copy's with its title and its branch: each has a row of its own", () => {
  const url = (number: number) => `https://example.com/pull/${number}`
  const read = new Map([
    [url(2518), { state: 'merged' as const, title: 'Sessions open faster', branch: 'agent-session', diff: { additions: 329, deletions: 59 } }],
    [url(2521), { state: 'open' as const, branch: 'agent-session', diff: { additions: 120, deletions: 9 } }],
    [url(4), { state: 'open' as const, branch: 'agent-site', diff: { additions: 2, deletions: 0 } }],
  ])
  const ended: SessionMeta = { id: 'e', status: 'done', startedAt: '2026-12-06T02:39:14.231Z', promptedAt: '2026-12-06T02:39:14.231Z', updatedAt: '2026-12-06T02:39:14.231Z', pr: { number: 2521, url: url(2521) }, earlierPrs: [{ number: 2518, url: url(2518) }], copyPrs: [{ repo: 'site', number: 4, url: url(4) }] }
  const [marked] = withPrStates([ended], { get: one => read.get(one) })
  assert.deepEqual(marked!.prDiff, { additions: 120, deletions: 9 })
  assert.deepEqual(marked!.earlierPrs, [{ number: 2518, url: url(2518), state: 'merged', title: 'Sessions open faster', branch: 'agent-session', diff: { additions: 329, deletions: 59 } }])
  // A copy's with its branch too, where its record does not name it: its row is the copy's row on that branch, or a row of its own.
  assert.deepEqual(marked!.copyPrs, [{ repo: 'site', number: 4, url: url(4), state: 'open', diff: { additions: 2, deletions: 0 }, branch: 'agent-site' }])
})

test("a working session's requests read as its copy's (`repo`) are that copy's, after the ones its record names, never the project's (#2577)", () => {
  const url = (number: number) => `https://github.com/vikejs/vike/pull/${number}`
  const working: SessionMeta = { id: 's', status: 'running', startedAt: '2026-12-08T06:57:33.642Z', promptedAt: '2026-12-08T06:57:33.642Z', updatedAt: '2026-12-08T06:57:33.642Z', copyPrs: [{ repo: 'vike', number: 3857, url: url(3857) }] }
  const read = new Map([[url(3858), { state: 'open' as const, branch: 'agent-previous-page-context-hydration' }], [url(3857), { state: 'merged' as const, branch: 'agent-session' }]])
  const ofSession = () => [
    { number: 3858, url: url(3858), branch: 'agent-previous-page-context-hydration', repo: 'vike' },
    { number: 3857, url: url(3857), branch: 'agent-session', repo: 'vike' },
  ]
  const [marked] = withPrStates([working], { get: one => read.get(one), ofSession })
  assert.deepEqual([marked!.pr, marked!.earlierPrs], [undefined, undefined])
  assert.deepEqual(marked!.copyPrs, [
    { repo: 'vike', number: 3857, url: url(3857), state: 'merged', branch: 'agent-session' },
    { repo: 'vike', number: 3858, url: url(3858), branch: 'agent-previous-page-context-hydration', state: 'open' },
  ])
})

test("each of a session's open requests is marked with its checks and its conflict, as its git host last listed them: its own, an earlier one's, a copy's", () => {
  const checks = [{ name: 'test', state: 'running' as const }]
  const read = new Map([
    ['https://example.com/pull/7', { state: 'open' as const, checks, conflictsWith: 'main' }],
    ['https://example.com/pull/6', { state: 'open' as const, checks: [{ name: 'lint', state: 'failed' as const }] }],
    ['https://example.com/pull/9', { state: 'merged' as const }],
  ])
  const session: SessionMeta = {
    id: 'a',
    status: 'done',
    startedAt: '2026-12-11T10:00:00.000Z',
    promptedAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    pr: { number: 7, url: 'https://example.com/pull/7' },
    earlierPrs: [{ number: 6, url: 'https://example.com/pull/6' }],
    copyPrs: [{ repo: 'site', number: 9, url: 'https://example.com/pull/9' }],
  }
  const [marked] = withPrStates([session], { get: url => read.get(url) })
  assert.deepEqual(marked!.prChecks, checks)
  assert.equal(marked!.prConflictsWith, 'main')
  assert.equal(marked!.earlierPrs?.[0]?.conflictsWith, undefined)
  assert.deepEqual(marked!.earlierPrs?.[0]?.checks, [{ name: 'lint', state: 'failed' }])
  assert.equal(marked!.copyPrs?.[0]?.checks, undefined)
})
