import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { PullRequestRead, RunFound } from '@openagt/hooks'
import { rpcHost } from '@openagt/hooks/testing'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cachedPrStates, cachedPrsForBranch } from './pulls.js'
import type { Request } from './requests.js'
import { runPrs } from './server.js'

// The run's pull requests, as the row above its message box shows them.

const RUN = '2026-11-26T00-43-44-681Z'
const found = (record: Record<string, unknown>): RunFound => ({ record: { status: 'done', ...record } }) as unknown as RunFound

test("a run's copies' pull requests are its own too, after the project's: a session with no project has only theirs", async () => {
  const own = { number: 47, url: 'https://github.com/o/test-project/pull/47' }
  const copy = { repo: 'oa-newuser', number: 9, url: 'https://github.com/o/oa-newuser/pull/9' }
  const both = rpcHost({ root: '/nowhere', run: async () => found({ pr: own, copyPrs: [copy] }) })
  assert.deepEqual((await runPrs(both, { agentId: RUN })).map(pr => pr.number), [47, 9])
  const copiesOnly = rpcHost({ root: '/nowhere', run: async () => found({ copyPrs: [copy] }) })
  assert.deepEqual(await runPrs(copiesOnly, { agentId: RUN }), [{ number: 9, url: copy.url }])
})

test("a working session's requests are read off its checkout, as soon as each is opened: the one on the branch it is on, after the ones its account opened on the branches it left; the dashboard is told they are its own", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'run-prs-'))
  try {
    const git = (at: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: at } })
    git('2026-12-05T21:38:00Z', 'init', '-q', '-b', 'agent-merged-pr-leaves-queue')
    git('2026-12-05T21:38:00Z', 'remote', 'add', 'origin', 'https://github.com/o/shop.git')
    git('2026-12-05T21:38:00Z', 'commit', '-q', '--allow-empty', '-m', 'first')
    git('2026-12-05T21:57:00Z', 'switch', '-q', '-c', 'agent-session-copies-like-project')
    // A contributor's request, checked out to review it, and left.
    git('2026-12-05T22:01:00Z', 'switch', '-q', '-c', 'codex/literal-hash-fragment-links')
    git('2026-12-05T22:10:00Z', 'switch', '-q', '-c', 'agent-home-button-opens-home')
    const request = (number: number, branch: string, createdAt: string, author = 'me-agent'): Request => ({ number, url: `https://github.com/o/shop/pull/${number}`, state: 'open', title: `Request ${number}`, draft: false, branch, head: '', createdAt, author })
    const listed = [
      request(2400, 'agent-session-copies-like-project', '2026-12-01T10:00:00Z'),
      request(2508, 'agent-merged-pr-leaves-queue', '2026-12-05T21:51:44Z'),
      request(2509, 'agent-session-copies-like-project', '2026-12-05T22:10:01Z'),
      request(2510, 'agent-home-button-opens-home', '2026-12-05T22:13:53Z'),
      request(2507, 'codex/literal-hash-fragment-links', '2026-12-05T21:45:00Z', 'a-contributor'),
      { ...request(7, 'agent-merged-pr-leaves-queue', '2026-12-05T21:52:00Z'), url: 'https://github.com/someone/else/pull/7' },
    ]
    // The project's requests, and the branch's, as this process last read them.
    const gitHost = async () => ({ requests: async (query: { branch?: string }) => ({ ok: true as const, requests: listed.filter(pr => query.branch === undefined || pr.branch === query.branch) }) })
    await cachedPrStates(dir, gitHost)
    await cachedPrsForBranch(dir, 'agent-home-button-opens-home', gitHost)
    const told: PullRequestRead[][] = []
    const record = { status: 'running', startedAt: '2026-12-05T21:38:42.875Z', branch: 'agent-home-button-opens-home', options: { github: { account: 'Me-Agent' } } }
    const working = rpcHost({ root: dir, run: async () => ({ checkout: dir, ...found(record) }), pullRequestsRead: prs => void told.push([...prs]) })
    assert.deepEqual(await runPrs(working, { agentId: RUN }), [
      { number: 2508, url: 'https://github.com/o/shop/pull/2508', state: 'open' },
      { number: 2509, url: 'https://github.com/o/shop/pull/2509', state: 'open' },
      { number: 2510, url: 'https://github.com/o/shop/pull/2510', state: 'open' },
    ])
    const theirs = (told.at(-1) ?? []).filter(pr => pr.run !== undefined).map(pr => [pr.number, pr.branch, pr.run])
    assert.deepEqual(theirs.sort(), [
      [2508, 'agent-merged-pr-leaves-queue', RUN],
      [2509, 'agent-session-copies-like-project', RUN],
      [2510, 'agent-home-button-opens-home', RUN],
    ])
    // Ended, its record names them, each once, its own last; nothing is read off its checkout.
    const ended = rpcHost({ root: dir, run: async () => ({ checkout: dir, ...found({ ...record, status: 'done', pr: { number: 2510, url: listed[3]!.url }, earlierPrs: [{ number: 2508, url: listed[1]!.url }, { number: 2509, url: listed[2]!.url }] }) }) })
    assert.deepEqual((await runPrs(ended, { agentId: RUN })).map(pr => pr.number), [2508, 2509, 2510])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
