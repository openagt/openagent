import { strict as assert } from 'node:assert'
import { mock, test } from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GitRunner, ProjectRef, RunSummary } from '@openagt/hooks'
import { fakeApp } from '@openagt/hooks/testing'
import { nodeGitRunner } from './git.js'
import { gitBranchesModule } from './module.js'

// What the runs left on this machine (`app.attention`), read again only once the runs or their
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
  await git(['checkout', '-q', '-b', 'agent-run1'], dir)
  await writeFile(join(dir, 'cart.txt'), 'cart\n')
  await git(['add', '-A'], dir)
  await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'cart'], dir)
  await git(['checkout', '-q', 'main'], dir)
  return { project: { id: 'p', name: 'p', dir }, origin }
}

test("what the runs left is read once while neither the runs nor the repository changed, and again once a branch was pushed or a run changed", async () => {
  const { project, origin } = await projectWithOrigin()
  try {
    let reads = 0
    const countedGit: GitRunner = (args, cwd) => {
      if (startsRead(args)) reads++
      return git(args, cwd)
    }
    const done: RunSummary = { id: 'run1', host: 'here', status: 'done', startedAt: '2026-07-16T00:00:00Z', endedAt: '2026-07-16T01:00:00Z', prompt: 'add the cart', branch: 'agent-run1' }
    let runs = [done]
    const attention = gitBranchesModule({ git: countedGit }).hooks['app.attention']!
    const app = fakeApp({ runs: async () => runs })
    const waiting = async () => (await attention({ project }, app)).filter(item => item.kind === 'waiting').map(item => [item.id, item.detail])

    assert.deepEqual(await waiting(), [['unpushed:run1', '1 commit']])
    assert.deepEqual(await waiting(), [['unpushed:run1', '1 commit']])
    assert.equal(reads, 1)

    // Pushed by hand: origin's copy of the branch is a ref written anew.
    await git(['push', '-q', 'origin', 'agent-run1'], project.dir)
    assert.deepEqual(await waiting(), [])
    assert.equal(reads, 2)

    // A run listed anew is read again.
    runs = [{ ...done, id: 'run2', branch: 'agent-run1' }]
    await waiting()
    assert.equal(reads, 3)
    await waiting()
    assert.equal(reads, 3)
  } finally {
    await rm(project.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})

test("once a minute old with nothing changed, what the runs left is answered as it was, and read again behind the answer", async () => {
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
    const done: RunSummary = { id: 'run1', host: 'here', status: 'done', startedAt: '2026-07-16T00:00:00Z', endedAt: '2026-07-16T01:00:00Z', prompt: 'add the cart', branch: 'agent-run1' }
    const attention = gitBranchesModule({ git: countedGit }).hooks['app.attention']!
    const app = fakeApp({ runs: async () => [done] })
    const waiting = async () => (await attention({ project }, app)).filter(item => item.kind === 'waiting').map(item => item.id)
    assert.deepEqual(await waiting(), ['unpushed:run1'])
    assert.equal(reads, 1)
    mock.timers.tick(61_000)
    // The read behind the answer is held: the answer does not wait on it.
    held = true
    assert.deepEqual(await waiting(), ['unpushed:run1'])
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(reads, 2)
    assert.deepEqual(await waiting(), ['unpushed:run1'])
    assert.equal(reads, 2)
    release()
  } finally {
    mock.timers.reset()
    await rm(project.dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})
