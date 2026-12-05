import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { branchesSince } from './left-branches.js'

/** git in `cwd`, its reflog entries dated `at` when given. */
const git = (cwd: string, at: string | undefined, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...(at !== undefined ? { GIT_COMMITTER_DATE: at } : {}) } })

test("the branches a checkout moved through since a time: each one switched from and to, a renamed one's both names, never a detached commit or one left before", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'left-branches-'))
  try {
    git(dir, '2020-01-01T00:00:00Z', 'init', '-q', '-b', 'main')
    git(dir, '2020-01-01T00:00:00Z', 'commit', '-q', '--allow-empty', '-m', 'first')
    git(dir, '2020-01-01T00:00:01Z', 'switch', '-q', '-c', 'someone-elses')
    git(dir, '2020-01-01T00:00:02Z', 'switch', '-q', 'main')
    const since = '2026-12-05T21:38:00Z'
    git(dir, '2026-12-05T21:40:00Z', 'branch', '-m', 'main', 'agent-merged-pr-leaves-queue')
    git(dir, '2026-12-05T21:57:00Z', 'switch', '-q', '-c', 'agent-session-copies-like-project', 'agent-merged-pr-leaves-queue')
    git(dir, '2026-12-05T22:05:00Z', 'checkout', '-q', '--detach')
    git(dir, '2026-12-05T22:10:00Z', 'switch', '-q', '-c', 'agent-home-button-opens-home')
    assert.deepEqual((await branchesSince(dir, since)).sort(), ['agent-home-button-opens-home', 'agent-merged-pr-leaves-queue', 'agent-session-copies-like-project', 'main'])
    assert.deepEqual(await branchesSince(dir, '2026-12-05T22:06:00Z'), ['agent-home-button-opens-home'], 'from its detached commit only')
    assert.deepEqual(await branchesSince(dir, 'not a time'), [])
    assert.deepEqual(await branchesSince(join(dir, 'gone'), since), [], 'no checkout: none')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
