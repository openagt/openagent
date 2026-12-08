import { strict as assert } from 'node:assert'
import { afterEach, test } from 'node:test'
import { forgetPullRequestStates, onPrMoved, pullRequestsRead, requestsOfRun } from './pr-states.js'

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
