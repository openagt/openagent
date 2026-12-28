import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { after, before, test } from 'node:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { cachedPrStates, cachedPrsForBranch, openPrs, prsForBranchOrThrow, requestsRead, type GitHostFor, type GitHostRequest } from './pulls.js'
import { REQUESTS_LIMIT, type RequestsQuery } from './requests.js'

// A request merged on GitHub leaves the list of what waits on the person at the next read of the
// project's open requests: how it stands (its run's mark, its bar's Merge PR) moves in that same
// read, not when the project's listing of every state next comes round.

let cwd: string
const PR: GitHostRequest = { number: 5, url: 'https://github.com/o/left/pull/5', state: 'open', title: 'A fix', draft: false, branch: 'agent-x', head: 'abc', createdAt: '2026-12-04T01:00:00Z' }

before(async () => {
  cwd = await realpath(await mkdtemp(join(tmpdir(), 'github-left-open-')))
  const git = nodeGitRunner()
  await git(['init', '-q'], cwd)
  await git(['remote', 'add', 'origin', 'https://github.com/o/left.git'], cwd)
})

after(async () => {
  await rm(cwd, { recursive: true, force: true })
})

/** GitHub, as `requests` reads it: the request as `state` says, each query recorded. */
function github(state: () => GitHostRequest['state'], more: GitHostRequest[] = []): { gitHost: GitHostFor; asked: RequestsQuery[] } {
  const asked: RequestsQuery[] = []
  const gitHost: GitHostFor = async () => ({
    requests: async query => {
      asked.push(query)
      const pr = { ...PR, state: state(), ...(state() === 'merged' ? { mergeCommit: 'def' } : {}) }
      const all = [pr, ...more]
      return { ok: true, requests: query.state === 'open' ? all.filter(one => one.state === 'open') : query.branch !== undefined ? all.filter(one => one.branch === query.branch) : all }
    },
  })
  return { gitHost, asked }
}

test("a request the open listing no longer has is read again on its branch in that listing: the branch's requests and the project's states say merged at once", async () => {
  let state: GitHostRequest['state'] = 'open'
  const { gitHost, asked } = github(() => state)
  assert.equal((await cachedPrsForBranch(cwd, 'agent-x', gitHost, { wait: true })).value?.[0]?.state, 'OPEN')
  await cachedPrStates(cwd, gitHost)
  state = 'merged'
  asked.length = 0
  assert.deepEqual(await openPrs(cwd, gitHost), [])
  assert.deepEqual(asked, [{ state: 'open' }, { branch: 'agent-x', state: 'all' }])
  // Both still cached, neither read again: each says how the request stands as the newest read said.
  assert.equal((await cachedPrsForBranch(cwd, 'agent-x', gitHost)).value?.[0]?.state, 'MERGED')
  assert.equal((await cachedPrsForBranch(cwd, 'agent-x', gitHost)).value?.[0]?.mergeCommit, 'def')
  assert.equal((await cachedPrStates(cwd, gitHost)).get(PR.url)?.state, 'merged')
  assert.equal(requestsRead().find(pr => pr.url === PR.url)?.state, 'merged')
  assert.equal(asked.length, 2)
})

test('a request still open, or missing from a listing cut at its limit, is not read again', async () => {
  const many = Array.from({ length: REQUESTS_LIMIT }, (_, at): GitHostRequest => ({ ...PR, number: 100 + at, url: `https://github.com/o/left/pull/${100 + at}`, branch: `other-${at}` }))
  let state: GitHostRequest['state'] = 'open'
  const { gitHost, asked } = github(() => state, many.slice(1))
  // Read open, uncached: whatever the test before left, it is open as of now.
  await prsForBranchOrThrow(cwd, 'agent-x', gitHost)
  assert.equal(requestsRead().find(pr => pr.url === PR.url)?.state, 'open')
  asked.length = 0
  await openPrs(cwd, gitHost)
  assert.deepEqual(asked, [{ state: 'open' }], 'still open: nothing more asked')
  // GitHub's listing of the open ones stops at its limit, the request among those left out.
  const cut: GitHostFor = async () => ({ requests: async query => (asked.push(query), { ok: true, requests: query.state === 'open' ? many : [] }) })
  state = 'merged'
  asked.length = 0
  await openPrs(cwd, cut)
  assert.deepEqual(asked, [{ state: 'open' }])
  // The same request missing from a whole listing is read again.
  asked.length = 0
  await openPrs(cwd, gitHost)
  assert.ok(asked.some(query => query.branch === 'agent-x'))
})
