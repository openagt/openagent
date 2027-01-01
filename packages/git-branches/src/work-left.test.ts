import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mock, test } from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import type { ProjectRef } from '@openagt/plugins'
import type { SessionSummary } from '@openagt/sessions'
import { pluginsWithSessions } from '@openagt/sessions/testing'
import { fakeApp } from '@openagt/ui/testing'
import { createCheckout } from './checkout.js'
import { inDashboard } from './in-dashboard.js'

// What the sessions left on this computer (`ui.attention`), read again only once the sessions or their
// repositories changed: every list of what waits asks it every few seconds.

const git = nodeGitRunner()

/** Whether this is the one `git for-each-ref` each read of the branches starts with: a git older than its `ahead-behind` atom (2.41) refuses it, and is asked a second one without. */
const startsRead = (args: readonly string[]): boolean => args.some(arg => arg.includes('%(ahead-behind:'))

async function projectWithOrigin(): Promise<{ project: ProjectRef; origin: string }> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-left-')))
  const origin = await realpath(await mkdtemp(join(tmpdir(), 'git-branches-left-origin-')))
  await git(['init', '-q', '-b', 'main'], dir)
  await writeFile(join(dir, 'README.md'), 'hi\n')
  await git(['add', '-A'], dir)
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init'], dir)
  await git(['init', '-q', '--bare', origin], origin)
  await git(['remote', 'add', 'origin', origin], dir)
  await git(['push', '-q', 'origin', 'main'], dir)
  await git(['fetch', '-q', 'origin'], dir)
  await git(['remote', 'set-head', 'origin', 'main'], dir)
  await git(['checkout', '-q', '-b', 'agent-session1'], dir)
  await writeFile(join(dir, 'cart.txt'), 'cart\n')
  await git(['add', '-A'], dir)
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'cart'], dir)
  await git(['checkout', '-q', 'main'], dir)
  return { project: { id: 'p', name: 'p', dir }, origin }
}

test("what the sessions left is read once while neither the sessions nor the repository changed, and again once a branch was pushed or a session changed", async () => {
  const { project, origin } = await projectWithOrigin()
  try {
    let reads = 0
    const countedGit: GitRunner = (args, cwd) => {
      if (startsRead(args)) reads++
      return git(args, cwd)
    }
    const done: SessionSummary = { id: 'session1', status: 'done', startedAt: '2026-07-16T00:00:00Z', endedAt: '2026-07-16T01:00:00Z', prompt: 'add the cart', branch: 'agent-session1' }
    let sessions = [done]
    const attention = inDashboard(countedGit).attention!
    const app = fakeApp({ plugins: pluginsWithSessions({ list: async () => sessions }) })
    const waiting = async () => (await attention({ project }, app)).filter(item => item.kind === 'waiting').map(item => [item.id, item.detail])

    assert.deepEqual(await waiting(), [['unpushed:session1', '1 commit']])
    assert.deepEqual(await waiting(), [['unpushed:session1', '1 commit']])
    assert.equal(reads, 1)

    // Pushed by hand: origin's copy of the branch is a ref written anew.
    await git(['push', '-q', 'origin', 'agent-session1'], project.dir)
    assert.deepEqual(await waiting(), [])
    assert.equal(reads, 2)

    // A session listed anew is read again.
    sessions = [{ ...done, id: 'session2', branch: 'agent-session1' }]
    await waiting()
    assert.equal(reads, 3)
    await waiting()
    assert.equal(reads, 3)
  } finally {
    await rm(project.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})

test("once a minute old with nothing changed, what the sessions left is answered as it was, and read again behind the answer", async () => {
  const { project, origin } = await projectWithOrigin()
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-04T00:00:00Z') })
  try {
    let reads = 0
    let release: () => void = () => {}
    let held = false
    const countedGit: GitRunner = async (args, cwd) => {
      if (startsRead(args)) {
        reads++
        if (held) await new Promise<void>(resolve => (release = resolve))
      }
      return git(args, cwd)
    }
    const done: SessionSummary = { id: 'session1', status: 'done', startedAt: '2026-07-16T00:00:00Z', endedAt: '2026-07-16T01:00:00Z', prompt: 'add the cart', branch: 'agent-session1' }
    const attention = inDashboard(countedGit).attention!
    const app = fakeApp({ plugins: pluginsWithSessions({ list: async () => [done] }) })
    const waiting = async () => (await attention({ project }, app)).filter(item => item.kind === 'waiting').map(item => item.id)
    assert.deepEqual(await waiting(), ['unpushed:session1'])
    assert.equal(reads, 1)
    mock.timers.tick(61_000)
    // The read behind the answer is held: the answer does not wait on it.
    held = true
    assert.deepEqual(await waiting(), ['unpushed:session1'])
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(reads, 2)
    assert.deepEqual(await waiting(), ['unpushed:session1'])
    assert.equal(reads, 2)
    release()
  } finally {
    mock.timers.reset()
    await rm(project.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})

test("what a finished session's checkout left uncommitted is asked of git once while other branches move, and again once its session went on or its index changed; five minutes old, the checkouts are read again behind the answer, one after the other", async () => {
  const { project, origin } = await projectWithOrigin()
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T00:00:00Z') })
  try {
    const { path } = await createCheckout(project.dir, { sessionId: 'session2' })
    await createCheckout(project.dir, { sessionId: 'session3' })
    let asked: string[] = []
    let running = 0
    let most = 0
    const countedGit: GitRunner = async (args, cwd) => {
      if (args[0] !== 'status') return git(args, cwd)
      asked.push(cwd)
      most = Math.max(most, ++running)
      return git(args, cwd).finally(() => running--)
    }
    const session2: SessionSummary = { id: 'session2', status: 'done', startedAt: '2026-07-16T00:00:00Z', endedAt: '2026-07-16T01:00:00Z', prompt: 'look at the cart', branch: 'agent-session2' }
    let sessions: SessionSummary[] = [session2, { ...session2, id: 'session3', branch: 'agent-session3' }]
    const attention = inDashboard(countedGit).attention!
    const app = fakeApp({ plugins: pluginsWithSessions({ list: async () => sessions }) })
    const uncommitted = async () => (await attention({ project }, app)).filter(item => item.kind === 'waiting' && item.id?.startsWith('uncommitted:')).map(item => item.id)
    const askedSince = () => asked.splice(0).length

    assert.deepEqual(await uncommitted(), [])
    assert.equal(askedSince(), 2)

    // Another branch is written: the sessions' work is read again, neither checkout is.
    await git(['branch', 'elsewhere'], project.dir)
    await uncommitted()
    assert.equal(askedSince(), 0)

    // The session went on, and left a file its index does not know.
    await writeFile(join(path, 'draft.txt'), 'draft\n')
    sessions = [{ ...session2, endedAt: '2026-07-16T02:00:00Z' }, sessions[1]!]
    assert.deepEqual(await uncommitted(), ['uncommitted:session2'])
    assert.equal(askedSince(), 1)

    // Staged by hand, then taken back: the index is written each time.
    await git(['add', '-A'], path)
    await git(['rm', '-q', '-f', 'draft.txt'], path)
    assert.deepEqual(await uncommitted(), [])
    assert.equal(askedSince(), 1)

    // Written by hand, which no stamp sees: found behind an answer once five minutes old.
    await writeFile(join(path, 'by-hand.txt'), 'mine\n')
    mock.timers.tick(5 * 60_000 + 1_000)
    most = 0
    await git(['branch', 'elsewhere-2'], project.dir)
    assert.deepEqual(await uncommitted(), [], 'answered as it was')
    while (asked.length < 2 || running > 0) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal(most, 1, 'one git at a time')
    await git(['branch', 'elsewhere-3'], project.dir)
    assert.deepEqual(await uncommitted(), ['uncommitted:session2'])
  } finally {
    mock.timers.reset()
    await rm(project.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})
