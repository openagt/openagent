import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { RunFound } from '@openagt/hooks'
import { rpcHost } from '@openagt/hooks/testing'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cachedPrStates } from './pulls.js'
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

test("a working session sent one task after another lists the request it opened on each branch its checkout left since it started, before the one its record names", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'run-prs-'))
  try {
    const git = (at: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: at } })
    git('2026-12-05T21:38:00Z', 'init', '-q', '-b', 'agent-merged-pr-leaves-queue')
    git('2026-12-05T21:38:00Z', 'remote', 'add', 'origin', 'https://github.com/o/shop.git')
    git('2026-12-05T21:38:00Z', 'commit', '-q', '--allow-empty', '-m', 'first')
    git('2026-12-05T21:57:00Z', 'switch', '-q', '-c', 'agent-session-copies-like-project')
    git('2026-12-05T22:10:00Z', 'switch', '-q', '-c', 'agent-home-button-opens-home')
    const request = (number: number, branch: string, createdAt: string): Request => ({ number, url: `https://github.com/o/shop/pull/${number}`, state: 'open', title: `Request ${number}`, draft: false, branch, head: '', createdAt })
    const listed = [
      request(2400, 'agent-session-copies-like-project', '2026-12-01T10:00:00Z'),
      request(2508, 'agent-merged-pr-leaves-queue', '2026-12-05T21:51:44Z'),
      request(2509, 'agent-session-copies-like-project', '2026-12-05T22:10:01Z'),
      request(2510, 'agent-home-button-opens-home', '2026-12-05T22:13:53Z'),
      { ...request(7, 'agent-merged-pr-leaves-queue', '2026-12-05T21:52:00Z'), url: 'https://github.com/someone/else/pull/7' },
    ]
    // The project's requests as this process last read them, which the session's row reads its states from.
    await cachedPrStates(dir, async () => ({ requests: async () => ({ ok: true, requests: listed }) }))
    const record = { status: 'running', startedAt: '2026-12-05T21:38:42.875Z', branch: 'agent-home-button-opens-home' }
    const working = rpcHost({ root: dir, run: async () => ({ checkout: dir, ...found(record) }) })
    assert.deepEqual(await runPrs(working, { agentId: RUN }), [
      { number: 2508, url: 'https://github.com/o/shop/pull/2508', state: 'open' },
      { number: 2509, url: 'https://github.com/o/shop/pull/2509', state: 'open' },
    ])
    const ended = rpcHost({ root: dir, run: async () => ({ checkout: dir, ...found({ ...record, status: 'done', pr: { number: 2510, url: listed[3]!.url }, earlierPrs: [{ number: 2508, url: listed[1]!.url }] }) }) })
    assert.deepEqual((await runPrs(ended, { agentId: RUN })).map(pr => pr.number), [2508, 2509, 2510], 'each once, its own last')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
