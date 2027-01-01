import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { addWorktree } from './worktree.js'
import { test } from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addSessionRepos } from './session-folder.js'
import { nodeGitRunner, isWorktreeRoot } from '@openagt/git'
import type { ProjectRef } from '@openagt/plugins'
import type { SessionSummary } from '@openagt/sessions'
import { pluginsWithSessions } from '@openagt/sessions/testing'
import { fakeApp } from '@openagt/ui/testing'
import { inDashboard } from './in-dashboard.js'

// What the module says needs the person of the work its sessions left, on real repositories.

const git = nodeGitRunner()

async function project(): Promise<ProjectRef> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-module-')))
  await git(['init', '-q', '-b', 'main'], dir)
  await writeFile(join(dir, 'README.md'), 'hi\n')
  await git(['add', '-A'], dir)
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], dir)
  return { id: 'p', name: 'p', dir }
}

test("a finished session's work left on this computer is what waits on the person: its commits never pushed, as its project's sessions say it", async () => {
  const p = await project()
  const origin = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-origin-')))
  try {
    await git(['init', '-q', '--bare', origin], origin)
    await git(['remote', 'add', 'origin', origin], p.dir)
    await git(['push', '-q', 'origin', 'main'], p.dir)
    await git(['fetch', '-q', 'origin'], p.dir)
    await git(['remote', 'set-head', 'origin', 'main'], p.dir)
    await git(['checkout', '-q', '-b', 'agent-session1'], p.dir)
    await writeFile(join(p.dir, 'cart.txt'), 'cart\n')
    await git(['add', '-A'], p.dir)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'cart'], p.dir)
    await git(['checkout', '-q', 'main'], p.dir)
    const done: SessionSummary = { id: 'session1', status: 'done', startedAt: '2026-07-16T00:00:00Z', endedAt: '2026-07-16T01:00:00Z', prompt: 'add the cart', branch: 'agent-session1' }
    const attention = inDashboard(git).attention!
    const items = await attention({ project: p }, fakeApp({ plugins: pluginsWithSessions({ list: async project => (project?.id === p.id ? [done] : []) }) }))
    assert.deepEqual(
      items.filter(item => item.kind === 'waiting').map(item => [item.id, item.words, item.detail, item.session]),
      [['unpushed:session1', 'Needs push', '1 commit', 'session1']],
    )
  } finally {
    await rm(p.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})

test("a session with no project whose copy of a project holds a commit never pushed waits on the person, as a project's session does", async () => {
  const p = await project()
  const origin = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-origin-')))
  const home = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-sessions-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    await git(['init', '-q', '--bare', origin], origin)
    await git(['remote', 'add', 'origin', origin], p.dir)
    await git(['push', '-q', 'origin', 'main'], p.dir)
    // The agent's `add`, mid-session: a copy of the project in the session's folder, on the session's branch.
    const added = await addSessionRepos(join(home, 'openagent-sessions'), 'session7', [], [p.dir], git)
    const copy = join(added.path, added.made[0]!.name)
    await writeFile(join(copy, 'date.txt'), 'December\n')
    await git(['add', '-A'], copy)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'date'], copy)
    const done: SessionSummary = { id: 'session7', status: 'done', startedAt: '2026-12-02T20:31:36Z', endedAt: '2026-12-02T20:33:00Z', prompt: 'add the date', options: { 'git-branches': { repos: added.repos } } }
    const attention = inDashboard(git).attention!
    const items = await attention({}, fakeApp({ plugins: pluginsWithSessions({ list: async project => (project === undefined ? [done] : []) }) }))
    assert.deepEqual(
      items.filter(item => item.kind === 'waiting').map(item => [item.id, item.words, item.detail, item.session]),
      [['unpushed:session7', 'Needs push', '1 commit', 'session7']],
    )
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(p.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})

test("a project removed with its files loses the agents' checkouts; removed without them, it keeps them", async () => {
  const p = await project()
  try {
    const { projectRemoved } = inDashboard(git).lifecycle!
    const { path } = await addWorktree(p.dir, { branch: 'agent-session1', sessionId: 'session1' }, git)
    assert.equal(await projectRemoved!(p, fakeApp(), { files: false }), undefined)
    assert.equal(await isWorktreeRoot(path, git), true)
    assert.deepEqual(await projectRemoved!(p, fakeApp(), { files: true }), { removed: ['.branches/agent-session1', '.branches'], kept: [] })
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})
