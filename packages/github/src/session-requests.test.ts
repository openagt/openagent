import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { PullRequestRead, RunSummary } from '@openagt/hooks'
import { keepOwners, requestsOfSessions } from './session-requests.js'

const at = (number: number, repo = 'r') => `https://github.com/o/${repo}/pull/${number}`
const named = (number: number) => ({ number, url: at(number) })
const session = (id: string, over: Partial<RunSummary> = {}): RunSummary => ({ id, status: 'done', startedAt: '2026-01-01T00:00:00Z', prompt: 'fix it', ...over })

test("a session's requests: the earlier ones, its own, its copies', each once and as last read; none for a session with none", () => {
  const read: PullRequestRead[] = [{ url: at(1), number: 1, state: 'merged', title: 'Add a cart' }, { url: at(2), number: 2, state: 'open', checks: [{ name: 'test', state: 'failed' } as never], conflictsWith: 'main' }]
  const requests = requestsOfSessions([session('a', { pr: named(2), earlierPrs: [named(1), named(2)], copyPrs: [{ number: 9, url: at(9, 'site'), repo: 'site' }, { number: 4, url: at(4, 'site'), repo: 'site' }] }), session('b')], read)
  assert.deepEqual([...requests], [['a', [{ ...named(1), state: 'merged', title: 'Add a cart' }, { ...named(2), state: 'open', checks: [{ name: 'test', state: 'failed' }], conflictsWith: 'main' }, { number: 4, url: at(4, 'site'), repo: 'site' }, { number: 9, url: at(9, 'site'), repo: 'site' }]]])
})

test('while it works, the requests a read found to be its own are its, before its record names them: the one on its branch last', () => {
  const read: PullRequestRead[] = [
    { url: at(21), number: 21, state: 'open', branch: 'agent-now', run: 'w' },
    { url: at(20), number: 20, state: 'merged', branch: 'agent-before', run: 'w' },
    { url: at(22, 'site'), number: 22, state: 'open', branch: 'agent-now', run: 'w', repo: 'site' },
    { url: at(23), number: 23, state: 'open', branch: 'other' },
  ]
  keepOwners(read)
  // A later read of the same requests, which says nothing of whose they are.
  const later = read.map(({ run: _run, repo: _repo, ...pr }) => pr)
  const of = (more: Partial<RunSummary> = {}) => requestsOfSessions([session('w', { status: 'working', branch: 'agent-now', ...more })], later).get('w')!.map(pr => [pr.number, pr.repo, pr.state])
  assert.deepEqual(of(), [[20, undefined, 'merged'], [21, undefined, 'open'], [22, 'site', 'open']])
  // Once its record names them, each is there once.
  assert.deepEqual(of({ pr: named(21), earlierPrs: [named(20)] }), [[20, undefined, 'merged'], [21, undefined, 'open'], [22, 'site', 'open']])
})
