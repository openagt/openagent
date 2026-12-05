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
