import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { nodeGitRunner } from '@openagt/git'
import type { ProjectRef } from '@openagt/plugins'
import { worktreePath } from '../folder/own-folder.js'
import type { SessionOptions } from '../session-options.js'
import { fakeSession } from '../testing.js'
import { makePlace, reclaimCheckout } from './package-steps.js'

// Where a session works with no module that makes checkouts.

test("with no module that makes checkouts, a session works in the project's own folder, or in a folder of its own with no project; what takes a checkout or a copy is refused, never made in the project's folder", async () => {
  const git = nodeGitRunner()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'package-steps-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const dir = join(home, 'shop')
    await git(['init', '-q', '-b', 'main', dir], home)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first'], dir)
    await writeFile(join(dir, 'notes.md'), 'the person is writing this\n')
    const project: ProjectRef = { id: 'shop', name: 'shop', dir }

    const options: SessionOptions = { 'git-branches': { worksIn: 'folder' } }
    const inFolder = fakeSession({ id: 'session1', project, options })
    await makePlace(inFolder, git)
    assert.deepEqual([inFolder.workspace, inFolder.facts['git-branches'], inFolder.context.length], [dir, undefined, 1])
    assert.equal(inFolder.env['TMPDIR'], join(home, 'openagent-sessions', 'session1', 'tmp'))
    inFolder.outcome = { status: 'done' }
    await reclaimCheckout(inFolder, git)
    assert.deepEqual(inFolder.facts['git-branches'], { reclaimed: { reclaimed: false, reason: "it worked in the project's folder" } })
    await stat(join(dir, 'notes.md'))

    const alone = fakeSession({ id: 'session2' })
    await makePlace(alone, git)
    assert.equal(alone.workspace, join(home, 'openagent-sessions', 'session2'))
    await writeFile(join(alone.workspace, 'notes.md'), 'work\n')
    alone.outcome = { status: 'done' }
    await reclaimCheckout(alone, git)
    await stat(join(alone.workspace, 'notes.md'))

    // One that had a checkout, resumed where nothing makes them.
    const resumed = fakeSession({ id: 'session3', project, resume: { text: 'more' } })
    await assert.rejects(makePlace(resumed, git), /works in a checkout of its own: that takes the module git-branches/)
    assert.equal(resumed.workspace, undefined)
    await assert.rejects(stat(worktreePath(dir, 'session3')))
    await assert.rejects(makePlace(fakeSession({ id: 'session4', options: { 'git-branches': { repos: [{ name: 'shop', from: dir }] } } }), git), /has copies of repos: that takes the module git-branches/)
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(home, { recursive: true, force: true })
  }
})
