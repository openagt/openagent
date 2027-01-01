import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git'
import type { ProjectRef } from '@openagt/plugins'
import { worktreePath } from '@openagt/sessions/folder'
import type { SessionContext } from '@openagt/sessions/plugin'
import { fakeSession as fakeSessionWithout } from '@openagt/sessions/testing'
import { makePlace, reclaimCheckout } from '@openagt/sessions/testing/session'
import { CLI_BIN_DIR } from '../bin-dir.js'
import { inSession } from '../in-session.js'
import { withCheckouts } from './support.js'

// What git-branches answers, put on the session's context for the steps after it.

const fakeSession: typeof fakeSessionWithout = given => fakeSessionWithout({ plugins: withCheckouts(), ...given })
const tellCopies = inSession().beforeAgent!

const SHOP: ProjectRef = { id: 'shop', name: 'shop', dir: '/projects/shop' }

test('the agent is told where the copies made for this start are: in a project, or when a resume made them; with none made, nothing', () => {
  const copies = (made: { name: string; from: string }[]) => ({ 'git-branches': { copies: { folder: '/sessions/s1', branch: 'agent-s1', made } } })
  const lib = [{ name: 'lib', from: '/repos/lib' }]
  const told = (given: Parameters<typeof fakeSession>[0]): number => {
    const ctx = fakeSession(given)
    void tellCopies(ctx)
    assert.ok(ctx.env['PATH']?.startsWith(join(CLI_BIN_DIR, '.').replace(/\/$/, '')), 'its `branches` command is on its PATH')
    return ctx.context.length
  }
  assert.equal(told({ project: SHOP, facts: copies(lib) }), 1)
  assert.equal(told({ resume: { text: 'go on' }, facts: copies(lib) }), 1)
  assert.equal(told({ facts: copies(lib) }), 0, 'a session with no project starts in the folder that holds them')
  assert.equal(told({ project: SHOP, facts: copies([]) }), 0)
  assert.equal(told({ project: SHOP }), 0)
})

test('where a session works is on its context as soon as it is made, with its scratch folder as TMPDIR; one whose copies of repos then fail still has its checkout reclaimed', async () => {
  const git = nodeGitRunner()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'package-steps-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const dir = join(home, 'shop')
    await git(['init', '-q', '-b', 'main', dir], home)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first'], dir)
    const project: ProjectRef = { id: 'shop', name: 'shop', dir }
    const main = (await git(['rev-parse', 'main'], dir)).trim()

    const ctx = fakeSession({ id: 'session1', project })
    await makePlace(ctx, git)
    assert.equal(ctx.workspace, worktreePath(dir, 'session1'))
    assert.equal(ctx.env['TMPDIR'], join(home, 'openagent-sessions', 'session1', 'tmp'))
    assert.deepEqual(ctx.facts['git-branches'], { branch: 'agent-session1', baseCommit: main })
    // Resumed, it goes on from what its record has: the commit its own work begins at stays.
    const resumed = fakeSession({ id: 'session1', project, resume: { text: 'more' }, facts: { 'git-branches': { branch: 'agent-session1', baseCommit: main } } })
    await makePlace(resumed, git)
    assert.deepEqual([resumed.workspace, resumed.facts['git-branches']], [ctx.workspace, { branch: 'agent-session1', baseCommit: main }])

    const failing = fakeSession({ id: 'session2', project, repos: [join(home, 'gone')] })
    await assert.rejects(makePlace(failing, git), /gone is not a git repository/)
    assert.equal(failing.workspace, worktreePath(dir, 'session2'))
    failing.outcome = { status: 'failed', error: 'make the checkout: no' }
    await reclaimCheckout(failing, git)
    assert.deepEqual(failing.facts['git-branches']?.reclaimed, { reclaimed: false, reason: 'next-message' })

    // In the project's own folder, which its agent is told: no branch is its own.
    const options: SessionContext['options'] = { 'git-branches': { worksIn: 'folder' } }
    const inFolder = fakeSession({ id: 'session3', project, options })
    await makePlace(inFolder, git)
    assert.deepEqual([inFolder.workspace, inFolder.facts['git-branches'], inFolder.context.length], [dir, undefined, 1])
    inFolder.outcome = { status: 'waiting', question: 'Ship it?' }
    await reclaimCheckout(inFolder, git)
    assert.deepEqual(inFolder.facts['git-branches'], { reclaimed: { reclaimed: false, reason: 'waiting' } })
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(home, { recursive: true, force: true })
  }
})
