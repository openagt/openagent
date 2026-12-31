import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listRequests, mergedSince, openRequestOf, parseRequests, requestsArgs, sinceFilter } from './requests.js'
import type { GhRunner } from './gh.js'

// One read for every question about pull requests: what is asked of gh, and what comes back.

const row = (over: Record<string, unknown> = {}) => ({ number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', title: 'T', isDraft: false, headRefName: 'agent-x', headRefOid: 'abc', createdAt: '2026-09-20T10:00:00Z', author: { login: 'octo', is_bot: false }, mergedAt: null, mergeCommit: null, autoMergeRequest: null, ...over })

test('the query becomes one gh listing: state (all by default), head branch, the limit, the fields', () => {
  assert.deepEqual(requestsArgs({}), ['pr', 'list', '--state', 'all', '--limit', '50', '--json', 'number,url,state,title,isDraft,headRefName,headRefOid,baseRefName,createdAt,author,mergedAt,mergeCommit,autoMergeRequest,additions,deletions,isCrossRepository'])
  assert.deepEqual(requestsArgs({ branch: 'agent-x', state: 'open' }).slice(0, 6), ['pr', 'list', '--state', 'open', '--head', 'agent-x'])
})

test("gh's rows become requests: states lowercased, the head as branch and sha, its author's login, mergedAt and mergeCommit only when set; a row without number and url is none", () => {
  const [open, merged, closed] = parseRequests([row(), row({ number: 8, state: 'MERGED', mergedAt: '2026-09-21T00:00:00Z', mergeCommit: { oid: 'm8' }, isDraft: true }), row({ number: 9, state: 'CLOSED' }), { title: 'junk' }])
  assert.deepEqual(open, { number: 7, url: 'https://github.com/o/r/pull/7', state: 'open', title: 'T', draft: false, branch: 'agent-x', head: 'abc', createdAt: '2026-09-20T10:00:00Z', author: 'octo' })
  assert.equal(merged?.state, 'merged')
  assert.equal(merged?.draft, true)
  assert.equal(merged?.mergedAt, '2026-09-21T00:00:00Z')
  assert.equal(merged?.mergeCommit, 'm8')
  assert.equal(closed?.state, 'closed')
  assert.equal(parseRequests([row(), { title: 'junk' }]).length, 1)
  assert.equal(parseRequests([row({ baseRefName: 'main' })])[0]?.base, 'main')
  // An author GitHub no longer has (a deleted account) is none.
  assert.equal(parseRequests([row({ author: null })])[0]?.author, undefined)
  assert.deepEqual(parseRequests('not a list'), [])
})

test('a request GitHub will merge by itself once its checks pass is armed; one without auto-merge is not', () => {
  const [armed, plain] = parseRequests([row({ autoMergeRequest: { enabledAt: '2026-11-15T10:00:00Z', mergeMethod: 'SQUASH' } }), row({ number: 8 })])
  assert.equal(armed?.armed, true)
  assert.equal(plain && 'armed' in plain, false)
})

test("a request's own lines added and taken out are kept, as GitHub counts its diff; none when it did not say them", () => {
  const [counted, unsaid] = parseRequests([row({ additions: 449, deletions: 68 }), row({ number: 8 })])
  assert.deepEqual([counted?.additions, counted?.deletions], [449, 68])
  assert.equal(unsaid && 'additions' in unsaid, false)
})

test('--since keeps what was created at or after it, or merged at or after it when only merged ones are asked for', () => {
  const requests = parseRequests([row({ createdAt: '2026-09-19T00:00:00Z' }), row({ number: 8, createdAt: '2026-09-21T00:00:00Z', state: 'MERGED', mergedAt: '2026-09-22T00:00:00Z' }), row({ number: 9, createdAt: '2026-09-18T00:00:00Z', state: 'MERGED', mergedAt: '2026-09-23T00:00:00Z' })])
  assert.deepEqual(sinceFilter(requests, { since: '2026-09-21T00:00:00Z' }).map(r => r.number), [8])
  assert.deepEqual(sinceFilter(requests, { since: '2026-09-22T12:00:00Z', state: 'merged' }).map(r => r.number), [9])
  assert.equal(sinceFilter(requests, {}).length, 3)
})

test('a listing gh cannot answer throws, so none and could-not-tell never look alike; the open request of a branch reads as none then', async () => {
  const failing: GhRunner = async () => {
    throw new Error('gh: not logged in')
  }
  await assert.rejects(listRequests('/repo', {}, failing), /not logged in/)
  assert.equal(await openRequestOf('/repo', 'agent-x', failing), undefined)
  const one: GhRunner = async args => {
    assert.deepEqual(args.slice(2, 6), ['--state', 'open', '--head', 'agent-x'])
    return JSON.stringify([row()])
  }
  assert.deepEqual(await openRequestOf('/repo', 'agent-x', one), { number: 7, url: 'https://github.com/o/r/pull/7' })
})

test("a branch's requests are this clone's: one of a stranger's fork, of a branch with the same name, is none; one from a fork whose commit is here is", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'github-requests-'))
  try {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim()
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'ours')
    const ours = row({ number: 8, url: 'https://github.com/o/r/pull/8', headRefOid: git('rev-parse', 'HEAD'), isCrossRepository: true })
    const theirs = row({ number: 9, url: 'https://github.com/o/r/pull/9', headRefOid: 'f'.repeat(40), isCrossRepository: true })
    const inRepo = row({ headRefOid: 'e'.repeat(40), isCrossRepository: false })
    const answering = (rows: object[]): GhRunner => async () => JSON.stringify(rows)
    assert.equal(await openRequestOf(dir, 'agent-x', answering([theirs])), undefined)
    assert.deepEqual(await openRequestOf(dir, 'agent-x', answering([theirs, ours])), { number: 8, url: ours.url })
    assert.deepEqual((await listRequests(dir, { branch: 'agent-x' }, answering([theirs, inRepo]))).map(request => request.number), [7])
    // The project's whole listing has everyone's.
    assert.deepEqual((await listRequests(dir, { state: 'open' }, answering([theirs, inRepo]))).map(request => request.number), [9, 7])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the requests merged since a time are searched by when they merged, to the second, however long ago they were opened', async () => {
  const asked: string[][] = []
  const gh = async (args: string[]) => {
    asked.push(args)
    return JSON.stringify([
      { number: 9, url: 'https://github.com/o/r/pull/9', state: 'MERGED', createdAt: '2026-11-01T00:00:00Z', mergedAt: '2026-12-25T02:00:00Z' },
      { number: 3, url: 'https://github.com/o/r/pull/3', state: 'MERGED', createdAt: '2026-12-24T09:00:00Z', mergedAt: '2026-12-24T10:59:59Z' },
    ])
  }
  const merged = await mergedSince('/work/r', '2026-12-24T11:00:00.250Z', gh)
  assert.deepEqual(asked[0]?.slice(0, 8), ['pr', 'list', '--state', 'merged', '--search', 'merged:>=2026-12-24T11:00:00Z', '--limit', '100'])
  assert.deepEqual(merged.map(pr => [pr.number, pr.mergedAt]), [[9, '2026-12-25T02:00:00Z']], 'one gh answered from before the second is left out')
})

test("requests are read by their numbers in one query; a number that is no request's, which fails gh's whole answer, is left out and the others asked again; another failure throws", async () => {
  const asked: string[][] = []
  const gh: GhRunner = async args => {
    asked.push(args)
    if (args.some(arg => arg.includes('p404:'))) throw new Error('gh: Could not resolve to a PullRequest with the number of 404.')
    return JSON.stringify({ data: { repository: { p7: row({ state: 'MERGED' }) } } })
  }
  assert.deepEqual((await listRequests('/repo', { repo: 'o/r', numbers: [7, 404] }, gh)).map(pr => [pr.number, pr.state]), [[7, 'merged']])
  assert.equal(asked.length, 2)
  assert.ok(asked[1]!.includes('owner=o') && asked[1]!.includes('name=r'))
  await assert.rejects(listRequests('/repo', { numbers: [7] }, async () => Promise.reject(new Error('gh: HTTP 502'))), /502/)
})
