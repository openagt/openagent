import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GitRunner } from '@openagt/hooks'
import { nodeGitRunner } from './git.js'
import { createCheckout } from './checkout.js'
import { readBranchStates } from './branch-state.js'
import { repoHasRemote } from './worktree.js'

// How many gits a run's page starts for its branch: its handoff and its pull request ask the same
// branch a moment apart, and every git started holds the daemon while it forks.

const git = nodeGitRunner()

/** A runner of its own (nothing kept from another test), counting what it is asked. */
function counting(): { run: GitRunner; asked: string[] } {
  const asked: string[] = []
  return { asked, run: (args, cwd) => (asked.push(args.join(' ')), git(args, cwd)) }
}

async function repoWithOrigin(): Promise<{ base: string; repo: string }> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'branches-asked-')))
  const repo = join(base, 'repo')
  await mkdir(repo)
  await git(['init', '-q', '-b', 'main'], repo)
  await git(['config', 'user.email', 't@t'], repo)
  await git(['config', 'user.name', 't'], repo)
  await writeFile(join(repo, 'index.html'), '<h1>Hello</h1>\n')
  await git(['add', '-A'], repo)
  await git(['commit', '-q', '-m', 'init'], repo)
  await git(['init', '-q', '--bare', join(base, 'origin.git')], base)
  await git(['remote', 'add', 'origin', join(base, 'origin.git')], repo)
  await git(['push', '-q', '-u', 'origin', 'main'], repo)
  await git(['remote', 'set-head', 'origin', 'main'], repo)
  return { base, repo }
}

test("the same branch asked again a moment later is answered by the first read; once a commit moved it, it is read anew", async () => {
  const { base, repo } = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { agentId: 'a1' })
    const commit = async (message: string): Promise<void> => {
      await writeFile(join(path, `${message}.md`), `${message}\n`)
      await git(['add', '-A'], path)
      await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', message], path)
    }
    await commit('notes')
    const { run, asked } = counting()
    const [[first], [second]] = await Promise.all([readBranchStates(repo, ['agent-a1'], run), readBranchStates(repo, ['agent-a1'], run)])
    const once = asked.length
    assert.ok(once > 0)
    const [third] = await readBranchStates(repo, ['agent-a1'], run)
    assert.equal(asked.length, once, 'no git started for the reads after the first')
    assert.deepEqual(second, first)
    assert.deepEqual(third, first)
    assert.deepEqual(first?.commits.map(c => c.subject), ['notes'])
    await commit('more')
    const [moved] = await readBranchStates(repo, ['agent-a1'], run)
    assert.deepEqual(moved?.commits.map(c => c.subject), ['more', 'notes'])
    // What the remote and the default branch are is kept still: only the branch's own facts are read again.
    assert.equal(asked.filter(args => args === 'remote').length, 1)
    assert.equal(asked.filter(args => args.startsWith('symbolic-ref')).length, 1)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test("a branch with no checkout out is answered by its first read while the repository's refs stay; one with a checkout is read again after a moment, and a checkout made for a branch at once", async t => {
  const { base, repo } = await repoWithOrigin()
  try {
    // A session that ended: its branch with its commit, no checkout left.
    const { path } = await createCheckout(repo, { agentId: 'a1' })
    await writeFile(join(path, 'notes.md'), 'notes\n')
    await git(['add', '-A'], path)
    await git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'notes'], path)
    await git(['worktree', 'remove', '--force', path], repo)
    const working = await createCheckout(repo, { agentId: 'a2' })
    t.mock.timers.enable({ apis: ['Date'] })
    const { run, asked } = counting()
    const [ended] = await readBranchStates(repo, ['agent-a1'], run)
    assert.deepEqual(ended?.commits.map(c => c.subject), ['notes'])
    assert.equal(ended?.pendingFiles, undefined)
    const once = asked.length
    t.mock.timers.tick(60_000)
    assert.deepEqual(await readBranchStates(repo, ['agent-a1'], run), [ended])
    assert.equal(asked.length, once, 'a minute later, nothing moved: no git started')

    // An agent at work writes files no stamp sees: its branch is read again once the answer is a moment old.
    await readBranchStates(repo, ['agent-a2'], run)
    const withCheckout = asked.length
    await readBranchStates(repo, ['agent-a2'], run)
    assert.equal(asked.length, withCheckout)
    await writeFile(join(working.path, 'draft.md'), 'draft\n')
    t.mock.timers.tick(3_000)
    const [atWork] = await readBranchStates(repo, ['agent-a2'], run)
    assert.deepEqual(atWork?.pendingFiles, ['draft.md'])

    // The ended session goes on: a checkout of its branch is made, and its files are read at once.
    await git(['worktree', 'add', '-q', join(repo, '.branches', 'agent-a1'), 'agent-a1'], repo)
    await writeFile(join(repo, '.branches', 'agent-a1', 'more.md'), 'more\n')
    const [resumed] = await readBranchStates(repo, ['agent-a1'], run)
    assert.deepEqual(resumed?.pendingFiles, ['more.md'])
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('whether a repository has a remote is asked again once its config changed, and not before', async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'branches-asked-')))
  try {
    await git(['init', '-q', '-b', 'main'], base)
    const { run, asked } = counting()
    assert.equal(await repoHasRemote(base, run), false)
    assert.equal(await repoHasRemote(base, run), false)
    assert.equal(asked.length, 1)
    await git(['remote', 'add', 'origin', join(base, 'elsewhere.git')], base)
    assert.equal(await repoHasRemote(base, run), true)
    assert.equal(asked.length, 2)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
