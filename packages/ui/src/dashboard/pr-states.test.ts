import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { afterEach, test } from 'node:test'
import { forgetPullRequestStates, onPrMoved, pullRequestState, pullRequestsRead, requestsOfRun } from './pr-states.js'
import { FRESH_WAIT_MS, forgetKept, keptRead } from './kept-reads.js'

afterEach(forgetPullRequestStates)

test("a request read as a run's stays that run's when a later read, which knows no runs, says how it stands; the lists are told when it becomes one", () => {
  let told = 0
  const stop = onPrMoved(() => told++)
  const url = 'https://github.com/o/r/pull/2511'
  pullRequestsRead([{ url, state: 'open', branch: 'agent-session-many-prs', number: 2511 }])
  assert.deepEqual([requestsOfRun('run-1'), told], [[], 1])
  pullRequestsRead([{ url, state: 'open', branch: 'agent-session-many-prs', number: 2511, run: 'run-1' }])
  assert.equal(told, 2, 'its run is news to the lists')
  pullRequestsRead([{ url, state: 'merged', branch: 'agent-session-many-prs', number: 2511 }])
  assert.deepEqual(requestsOfRun('run-1'), [{ url, state: 'merged', branch: 'agent-session-many-prs', number: 2511, run: 'run-1' }])
  assert.deepEqual(requestsOfRun('run-2'), [])
  stop()
})

test("a session's request stays its own when a project's listing of what waits on the person, which says no number, reads it after: vike #3858 left its session's row at each such listing (#2577)", () => {
  const url = 'https://github.com/vikejs/vike/pull/3858'
  const branch = 'agent-previous-page-context-hydration'
  pullRequestsRead([{ url, state: 'open', branch, number: 3858, additions: 154, deletions: 45, run: 'session-1', repo: 'vike' }])
  // As the github module's attention read says it: every request read, then the project's open ones, by address alone.
  pullRequestsRead([{ url, state: 'open', branch, number: 3858, additions: 154, deletions: 45 }, { url, state: 'open', title: 'Hydrate the previous page context', branch }])
  assert.deepEqual(requestsOfRun('session-1'), [{ url, state: 'open', branch, number: 3858, additions: 154, deletions: 45, run: 'session-1', repo: 'vike', title: 'Hydrate the previous page context' }])
  // A read that names another run names its copy, or none: the request is not the copy's any more.
  pullRequestsRead([{ url, state: 'open', number: 3858, run: 'session-2' }])
  assert.deepEqual([requestsOfRun('session-1'), requestsOfRun('session-2').map(pr => pr.repo)], [[], [undefined]])
})

test('a request that moved is never answered by what was read before it: "Waiting on human" read on it is waited for, as the session\'s own page is (#2619 waited 15 s)', async () => {
  forgetKept()
  const url = 'https://github.com/o/r/pull/2619'
  pullRequestsRead([{ url, state: 'open', number: 2619 }])
  await keptRead('waiting', async () => 'open')
  // Read again and the same: the kept answer still stands in for a slow read.
  pullRequestsRead([{ url, state: 'open', number: 2619 }])
  assert.equal(await keptRead('waiting', () => new Promise<string>(() => {})), 'open')
  // Merged: what the lists read on it waits for the fresh answer.
  pullRequestsRead([{ url, state: 'merged', number: 2619 }])
  const asked = keptRead('waiting', () => new Promise<string>(resolve => setTimeout(() => resolve('merged'), FRESH_WAIT_MS * 2)))
  assert.equal(await asked, 'merged')
  forgetKept()
})

test("a request's checks: a read that changes them tells the lists; one that says none of them keeps them; merged, it has none to wait on", () => {
  let told = 0
  const stop = onPrMoved(() => told++)
  const url = 'https://github.com/o/r/pull/12'
  try {
    pullRequestsRead([{ url, state: 'open', checks: [{ name: 'test', state: 'running' }] }])
    assert.equal(told, 1)
    pullRequestsRead([{ url, state: 'open', checks: [{ name: 'test', state: 'running' }] }])
    assert.equal(told, 1, 'the same checks are no news')
    pullRequestsRead([{ url, state: 'open', checks: [{ name: 'test', state: 'failed' }] }])
    assert.equal(told, 2, 'a check that ended is')
    // The listing of what waits on the person says no checks: they stay as the last read said them.
    pullRequestsRead([{ url, state: 'open' }])
    assert.deepEqual(pullRequestState(url)?.checks, [{ name: 'test', state: 'failed' }])
    pullRequestsRead([{ url, state: 'merged' }])
    assert.equal(pullRequestState(url)?.checks, undefined)
  } finally {
    stop()
  }
})

test("a request's conflict goes with its checks: a read of them that says one tells the lists, one that does not says it has none; a read without checks keeps it", () => {
  let told = 0
  const stop = onPrMoved(() => told++)
  const url = 'https://github.com/o/r/pull/13'
  const checks = [{ name: 'test', state: 'passed' as const }]
  try {
    pullRequestsRead([{ url, state: 'open', checks }])
    pullRequestsRead([{ url, state: 'open', checks, conflictsWith: 'main' }])
    assert.equal(told, 2, 'a conflict is news, its checks the same')
    assert.equal(pullRequestState(url)?.conflictsWith, 'main')
    pullRequestsRead([{ url, state: 'open' }])
    assert.equal(pullRequestState(url)?.conflictsWith, 'main', 'the listing of what waits says no checks, nor their conflict')
    pullRequestsRead([{ url, state: 'open', checks }])
    assert.equal(told, 3)
    assert.equal(pullRequestState(url)?.conflictsWith, undefined, 'fixed')
    pullRequestsRead([{ url, state: 'open', checks, conflictsWith: 'main' }])
    pullRequestsRead([{ url, state: 'merged' }])
    assert.equal(pullRequestState(url)?.conflictsWith, undefined)
  } finally {
    stop()
  }
})
