import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { branchesWorked, copyBranches } from './left-branches.js'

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
    assert.deepEqual((await branchesWorked(dir, since, 'r1')).sort(), ['agent-home-button-opens-home', 'agent-merged-pr-leaves-queue', 'agent-session-copies-like-project', 'main'])
    assert.deepEqual(await branchesWorked(dir, '2026-12-05T22:06:00Z', 'r1'), ['agent-home-button-opens-home'], 'from its detached commit only')
    assert.deepEqual(await branchesWorked(dir, 'not a time', 'r1'), [])
    assert.deepEqual(await branchesWorked(join(dir, 'gone'), since, 'r1'), [], 'no checkout: none')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the branches a session made beside its checkout, marked as its own, are among them, never another session's (#2577)", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'left-branches-'))
  try {
    git(dir, undefined, 'init', '-q', '-b', 'agent-first')
    git(dir, undefined, 'commit', '-q', '--allow-empty', '-m', 'first')
    const since = new Date(Date.now() - 1000).toISOString()
    git(dir, undefined, 'worktree', 'add', '-q', '-b', 'agent-second', join(dir, '.branches', 'agent-second'))
    git(dir, undefined, 'worktree', 'add', '-q', '-b', 'agent-other', join(dir, '.branches', 'agent-other'))
    git(dir, undefined, 'config', 'branch.agent-second.openagent-run', 'r1')
    git(dir, undefined, 'config', 'branch.agent-other.openagent-run', 'r2')
    assert.deepEqual(await branchesWorked(dir, since, 'r1'), ['agent-second'], "its checkout never left its branch: the sibling's is said by its mark")
    assert.deepEqual(await branchesWorked(join(dir, '.branches', 'agent-other'), since, 'r1'), ['agent-second'], 'read from any worktree')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("every branch of a session's copies of repos, its worktree's among them; none for a session with no copies (vikejs/vike#3858, #2579)", async () => {
  const home = mkdtempSync(join(tmpdir(), 'copy-branches-'))
  try {
    const id = '2026-12-08T06-57-33-642Z'
    const vike = join(home, id, 'vike')
    mkdirSync(vike, { recursive: true })
    git(vike, undefined, 'init', '-q', '-b', `agent-${id}`)
    git(vike, undefined, 'commit', '-q', '--allow-empty', '-m', 'first')
    git(vike, undefined, 'worktree', 'add', '-q', '-b', 'agent-previous-page-context-hydration', join(vike, '.branches', 'agent-previous-page-context-hydration'))
    // A folder of the session's that is no repository has no branch.
    mkdirSync(join(home, id, 'notes'))
    assert.deepEqual((await copyBranches(id, undefined, home)).sort(), [`agent-${id}`, 'agent-previous-page-context-hydration'])
    assert.deepEqual(await copyBranches('2026-12-08T07-00-00-000Z', undefined, home), [])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
