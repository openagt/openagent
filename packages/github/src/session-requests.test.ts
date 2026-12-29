import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { PullRequestRead, SessionWithRequests } from '@openagt/sessions'
import { onPrMoved, prStates, type GitHostRequest } from './pulls.js'
import { keepOwner, ownedRequests, requestsOfSessions } from './session-requests.js'

const at = (number: number, repo = 'r') => `https://github.com/o/${repo}/pull/${number}`
const named = (number: number) => ({ number, url: at(number) })
const session = (id: string, over: Partial<SessionWithRequests> = {}): SessionWithRequests => ({ id, status: 'done', ...over })

test("a session's requests: the earlier ones, its own, its copies', each once and as last read; none for a session with none", () => {
  const read: PullRequestRead[] = [{ url: at(1), number: 1, state: 'merged', title: 'Add a cart' }, { url: at(2), number: 2, state: 'open', checks: [{ name: 'test', state: 'failed' } as never], conflictsWith: 'main' }]
  const requests = requestsOfSessions([session('a', { pr: named(2), earlierPrs: [named(1), named(2)], copyPrs: [{ number: 9, url: at(9, 'site'), repo: 'site' }, { number: 4, url: at(4, 'site'), repo: 'site' }] }), session('b')], read)
  assert.deepEqual([...requests], [['a', [{ ...named(1), state: 'merged', title: 'Add a cart' }, { ...named(2), state: 'open', checks: [{ name: 'test', state: 'failed' }], conflictsWith: 'main' }, { number: 4, url: at(4, 'site'), repo: 'site' }, { number: 9, url: at(9, 'site'), repo: 'site' }]]])
})

test('while it works, the requests a read found to be its own are its, before its record names them: the one on its branch last', () => {
  const read: PullRequestRead[] = [
    { url: at(21), number: 21, state: 'open', branch: 'agent-now' },
    { url: at(20), number: 20, state: 'merged', branch: 'agent-before' },
    { url: at(22, 'site'), number: 22, state: 'open', branch: 'agent-now' },
    { url: at(23), number: 23, state: 'open', branch: 'other' },
  ]
  keepOwner('w', [{ url: at(21) }, { url: at(20) }, { url: at(22, 'site'), repo: 'site' }])
  const of = (more: Partial<SessionWithRequests> = {}) => requestsOfSessions([session('w', { status: 'working', branch: 'agent-now', ...more })], read).get('w')!.map(pr => [pr.number, pr.repo, pr.state])
  assert.deepEqual(of(), [[20, undefined, 'merged'], [21, undefined, 'open'], [22, 'site', 'open']])
  // Once its record names them, each is there once.
  assert.deepEqual(of({ pr: named(21), earlierPrs: [named(20)] }), [[20, undefined, 'merged'], [21, undefined, 'open'], [22, 'site', 'open']])
})

test("a request found to be a session's stays its own when it is read again, by a read that knows no sessions; the lists are told when it becomes one, and when it becomes another's (vike #3858, #2577)", async () => {
  const request: GitHostRequest = { number: 3858, url: at(3858, 'vike'), state: 'open', title: 'Hydrate the previous page context', draft: false, branch: 'agent-hydration', head: 'abc', createdAt: '2026-12-08T08:00:00Z', additions: 154, deletions: 45 }
  const read = (state: GitHostRequest['state'], additions = 154) => prStates('/owned', async () => ({ requests: async () => ({ ok: true as const, requests: [{ ...request, state, additions }] }) }))
  const owned = () => ownedRequests().filter(pr => pr.url === request.url)
  let told = 0
  const stop = onPrMoved(() => told++)
  try {
    await read('open')
    assert.deepEqual([owned().map(pr => pr.session), told], [[undefined], 1], 'read for the first time')
    keepOwner('session-1', [{ url: request.url, repo: 'vike' }])
    assert.equal(told, 2, 'its session is news to the lists')
    keepOwner('session-1', [{ url: request.url, repo: 'vike' }])
    await read('open')
    assert.equal(told, 2, 'the same again is none')
    await read('open', 160)
    assert.equal(told, 3, 'more lines are')
    await read('merged', 160)
    assert.equal(told, 4)
    assert.deepEqual(owned(), [{ url: request.url, number: 3858, state: 'merged', title: request.title, branch: request.branch, additions: 160, deletions: 45, session: 'session-1', repo: 'vike' }])
    // A read that finds it another session's names its copy, or none: it is not the copy's any more.
    keepOwner('session-2', [{ url: request.url }])
    assert.deepEqual([owned().map(pr => [pr.session, pr.repo]), told], [[['session-2', undefined]], 5])
  } finally {
    stop()
  }
})
