import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { projectScope, SESSIONS } from '@openagt/local-data'
import { dataScopeAt } from './data-scope.js'
import { sessionsHome } from './sessions-home.js'

test("a folder's data is its project's: the clone's own from any of its worktrees, by its repository's address once it has one; outside a repository, the folder's own", async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'data-scope-')))
  try {
    const repo = join(base, 'shop')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
    await mkdir(join(repo, 'src'), { recursive: true })
    git('init', '-q', '-b', 'main')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first')
    git('worktree', 'add', '-q', '-b', 'agent-1', join(base, 'worktree'))
    for (const at of [repo, join(repo, 'src'), join(base, 'worktree')]) assert.deepEqual(await dataScopeAt(at), projectScope({ dir: repo }), at)
    git('remote', 'add', 'origin', 'https://example.com/Acme/shop.git')
    for (const at of [repo, join(base, 'worktree')]) assert.deepEqual(await dataScopeAt(at), projectScope({ dir: repo, remote: 'example.com/acme/shop' }), at)
    assert.deepEqual(await dataScopeAt(base), projectScope({ dir: base }))
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test("a session with no project's folder is of the sessions, in one scope for all of them", async () => {
  const home = sessionsHome()
  const folder = join(home, '2026-11-06T10-00-00-000Z')
  await mkdir(folder, { recursive: true })
  try {
    assert.deepEqual(await dataScopeAt(folder), SESSIONS)
    assert.deepEqual(await dataScopeAt(home), SESSIONS)
    assert.notDeepEqual(await dataScopeAt(`${home}-other`), SESSIONS)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
