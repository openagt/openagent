import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { onPrMoved, prStates, type GitHostRequest } from './pulls.js'
import { keepOwner, ownedRequests } from './session-requests.js'

const at = (number: number, repo = 'r') => `https://github.com/o/${repo}/pull/${number}`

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
