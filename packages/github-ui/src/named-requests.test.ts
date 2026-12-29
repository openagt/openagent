import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { after, before, test } from 'node:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import { COMPUTER } from '@openagt/local-data'
import { memoryStore } from '@openagt/local-data/testing'
import { fakeApp } from '@openagt/ui/testing'
import { readNamed, requestsRead, type GitHostFor, type GitHostRequest, type RequestsQuery } from '@openagt/github'
import { NAMED_AGAIN_MS } from '@openagt/github/testing'
import { MERGED_REQUESTS, githubUiModule } from './module.js'

// A session's request older than its repository's newest 50 is read by its number, so it stands on
// its row and its page as it does on GitHub (#3166); merged, it is kept, and never asked again.

let cwd: string

before(async () => {
  cwd = await realpath(await mkdtemp(join(tmpdir(), 'github-named-')))
  const git = nodeGitRunner()
  await git(['init', '-q'], cwd)
  await git(['remote', 'add', 'origin', 'https://github.com/o/named.git'], cwd)
})

after(async () => {
  await rm(cwd, { recursive: true, force: true })
})

const url = (number: number) => `https://github.com/o/named/pull/${number}`
const request = (number: number, state: GitHostRequest['state']): GitHostRequest => ({ number, url: url(number), state, title: `Request ${number}`, draft: false, branch: `agent-${number}`, head: 'abc', createdAt: '2026-12-01T10:00:00Z', additions: 12, deletions: 3 })
const stateOf = (number: number) => requestsRead().find(pr => pr.url === url(number))?.state

/** GitHub, whose listing has `listed` only; each read by numbers is recorded. */
function github(listed: GitHostRequest[], older: () => GitHostRequest[]): { gitHost: GitHostFor; asked: (readonly number[])[] } {
  const asked: (readonly number[])[] = []
  const gitHost: GitHostFor = async () => ({
    requests: async (query: RequestsQuery) => {
      if (query.numbers === undefined) return { ok: true, requests: listed }
      asked.push(query.numbers)
      return { ok: true, requests: older().filter(pr => query.numbers!.includes(pr.number)) }
    },
  })
  return { gitHost, asked }
}

test('the requests sessions name that the listing does not have are read in one read by their numbers; one not merged is read again a minute later, a merged one never; a merged one is still merged after a restart', async () => {
  const store = memoryStore()
  const lifecycle = githubUiModule({ merges: () => () => {}, store }).ui.lifecycle!
  await lifecycle.started!(fakeApp())
  let state: GitHostRequest['state'] = 'open'
  const { gitHost, asked } = github([request(90, 'open')], () => [request(12, 'merged'), request(13, state)])
  let told = 0
  let clock = 1_000_000
  const read = () => readNamed([url(12), url(13), url(90), url(12), 'https://github.com/o/other/pull/4'], { cwd, gitHost }, () => told++, () => clock)

  await read()
  assert.deepEqual(asked, [[12, 13]], "not the listed one, nor another repository's")
  assert.deepEqual([stateOf(12), stateOf(13), told], ['merged', 'open', 1])
  assert.deepEqual(requestsRead().find(pr => pr.url === url(12))?.additions, 12)

  await read()
  assert.equal(asked.length, 1, 'not again within the minute')
  state = 'merged'
  clock += NAMED_AGAIN_MS
  await read()
  assert.deepEqual(asked.slice(1), [[13]])
  assert.equal(stateOf(13), 'merged')
  clock += NAMED_AGAIN_MS
  await read()
  assert.equal(asked.length, 2, 'both merged: nothing more to ask')

  const kept = JSON.parse((await store.read(COMPUTER, MERGED_REQUESTS))!) as Record<string, GitHostRequest>
  assert.deepEqual(Object.keys(kept).sort(), [url(12), url(13)])
  await lifecycle.stopping!({ pause: false }, fakeApp())

  // Another process: its store has a request this one has not read.
  const other = memoryStore()
  await other.save(COMPUTER, { [MERGED_REQUESTS]: JSON.stringify({ [url(14)]: request(14, 'merged') }) })
  const again = githubUiModule({ merges: () => () => {}, store: other }).ui.lifecycle!
  await again.started!(fakeApp())
  assert.equal(stateOf(14), 'merged')
  await readNamed([url(14)], { cwd, gitHost })
  assert.equal(asked.length, 2, 'kept merged: not asked')
  await again.stopping!({ pause: false }, fakeApp())
})

test("the project's read of what waits asks for every request its sessions name, and tells the lists again once they are read", async () => {
  const named: string[][] = []
  const attention = githubUiModule({
    onGithub: async () => true,
    openRequests: async () => [],
    runRequests: async () => [],
    requestStates: async () => undefined,
    requestChecks: async () => undefined,
    agentLogins: async () => [],
    namedRequests: async (urls, _where, told) => {
      named.push([...urls])
      told()
    },
  }).ui.attention as (args: unknown, app: unknown) => Promise<unknown>
  let told = 0
  const runs = [{ id: 'a', status: 'done', pr: { number: 12, url: url(12) }, earlierPrs: [{ number: 13, url: url(13) }] }, { id: 'b', status: 'done' }]
  await attention({ project: { id: 'named', name: 'named', dir: cwd }, pullRequestsRead: () => told++ }, fakeApp({ runs: async () => runs as never }))
  assert.deepEqual(named, [[url(12), url(13)]])
  assert.equal(told, 2)
})
