import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createPlugins } from '@openagt/plugins'
import { memoryStore } from '@openagt/local-data/testing'
import type { OwnedRequest, SessionWithRequests } from './pull-request.js'
import { onRequestMoved, requestsOfSessions, requestsReadBy } from './requests.js'

const at = (number: number, repo = 'r') => `https://github.com/o/${repo}/pull/${number}`
const named = (number: number) => ({ number, url: at(number) })
const session = (id: string, over: Partial<SessionWithRequests> = {}): SessionWithRequests => ({ id, status: 'done', ...over })

test('the pull requests read are those of every module that reads some, and each tells when one moved', () => {
  const listeners: (() => void)[] = []
  const host = (name: string, number: number) => ({ module: { name, sessions: { requests: { read: () => [{ url: at(number), state: 'open' }], onMoved: (listener: () => void) => (listeners.push(listener), () => void listeners.splice(listeners.indexOf(listener), 1)) } } } })
  const plugins = createPlugins([host('one', 1), { module: { name: 'none' } }, host('two', 2)], { store: memoryStore() })
  assert.deepEqual(requestsReadBy(plugins).map(pr => pr.url), [at(1), at(2)])
  let told = 0
  const stop = onRequestMoved(plugins, () => told++)
  listeners.forEach(listener => listener())
  assert.equal(told, 2)
  stop()
  assert.equal(listeners.length, 0)
})

test("a session's requests: the earlier ones, its own, its copies', each once and as last read; none for a session with none", () => {
  const read: OwnedRequest[] = [{ url: at(1), number: 1, state: 'merged', title: 'Add a cart' }, { url: at(2), number: 2, state: 'open', checks: [{ name: 'test', state: 'failed' } as never], conflictsWith: 'main' }]
  const requests = requestsOfSessions([session('a', { pr: named(2), earlierPrs: [named(1), named(2)], copyPrs: [{ number: 9, url: at(9, 'site'), repo: 'site' }, { number: 4, url: at(4, 'site'), repo: 'site' }] }), session('b')], read)
  assert.deepEqual([...requests], [['a', [{ ...named(1), state: 'merged', title: 'Add a cart' }, { ...named(2), state: 'open', checks: [{ name: 'test', state: 'failed' }], conflictsWith: 'main' }, { number: 4, url: at(4, 'site'), repo: 'site' }, { number: 9, url: at(9, 'site'), repo: 'site' }]]])
})

test('while it works, the requests a read found to be its own are its, before its record names them: the one on its branch last', () => {
  const read: OwnedRequest[] = [
    { url: at(21), number: 21, state: 'open', branch: 'agent-now', session: 'w' },
    { url: at(20), number: 20, state: 'merged', branch: 'agent-before', session: 'w' },
    { url: at(22, 'site'), number: 22, state: 'open', branch: 'agent-now', session: 'w', repo: 'site' },
    { url: at(23), number: 23, state: 'open', branch: 'other' },
  ]
  const of = (more: Partial<SessionWithRequests> = {}) => requestsOfSessions([session('w', { status: 'working', branch: 'agent-now', ...more })], read).get('w')!.map(pr => [pr.number, pr.repo, pr.state])
  assert.deepEqual(of(), [[20, undefined, 'merged'], [21, undefined, 'open'], [22, 'site', 'open']])
  // Once its record names them, each is there once.
  assert.deepEqual(of({ pr: named(21), earlierPrs: [named(20)] }), [[20, undefined, 'merged'], [21, undefined, 'open'], [22, 'site', 'open']])
})
