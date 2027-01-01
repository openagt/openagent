import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sessionsHome } from '@openagt/local-data'
import type { ProjectRef } from '@openagt/plugins'
import { scratchFolder, sessionFolder, worktreePath } from '@openagt/sessions/folder'
import { findSession, git, localHost, removeRepo, testRepo, writeSession } from '@openagt/sessions/testing/session'
import { withCheckouts } from './support.js'

// This computer's host deleting a session with a checkout. Against real git: "was the work actually gone, and the
// branch kept" is not a question a fake answers.

const here = localHost({ plugins: withCheckouts(), host: 'this-box' })
const projectAt = (dir: string): ProjectRef => ({ id: 'shop', name: 'shop', dir })

/** Record a session the way a session's process does: the two files that put its row in a list. */
async function recordSession(repo: string, id: string): Promise<void> {
  assert.ok((await writeSession(repo, { id, startedAt: '2026-01-01T00:00:00.000Z', status: 'stopped' }, [{ kind: 'ended', status: 'stopped' }])).ok, 'the record landed')
}

test('deleting a session whose checkout holds uncommitted work drops the work with the checkout, and its scratch folder, and keeps the branch, unpushed (#1032/#1774)', async () => {
  const repo = await testRepo()
  const id = 'session1'
  const scratch = scratchFolder(sessionsHome(), id)
  try {
    const checkout = worktreePath(repo, id)
    await git(['worktree', 'add', '-q', '-b', 'agent-session1', checkout, 'main'], repo)
    await writeFile(join(checkout, 'index.html'), '<h1>Welcome!</h1>\n')
    await mkdir(scratch, { recursive: true })
    await writeFile(join(scratch, 'shot.png'), 'png')
    await recordSession(repo, id)
    await here.delete!({ id, project: projectAt(repo) })
    await assert.rejects(() => stat(checkout), 'the checkout is gone, uncommitted edit and all')
    await assert.rejects(() => stat(sessionFolder(sessionsHome(), id)), 'its scratch folder is gone, and the session folder it alone held')
    assert.equal(await findSession(repo, id), undefined)
    assert.equal((await git(['rev-parse', '--verify', 'refs/heads/agent-session1'], repo)).trim().length, 40, "the branch stays: it is git's")
    assert.equal((await git(['ls-remote', '--heads', 'origin', 'agent-session1'], repo)).trim(), '', 'the branch was not pushed on the way out')
  } finally {
    await removeRepo(repo)
    await rm(sessionFolder(sessionsHome(), id), { recursive: true, force: true })
  }
})

test('a folder that is no checkout is never deleted as one: the delete is refused, and what it holds stays', async () => {
  const repo = await testRepo()
  try {
    const folder = worktreePath(repo, 'session2')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'notes.md'), 'work\n')
    await recordSession(repo, 'session2')
    await assert.rejects(() => here.delete!({ id: 'session2', project: projectAt(repo) }), /is not a git worktree; left alone/)
    await stat(join(folder, 'notes.md'))
    assert.ok(await findSession(repo, 'session2'), 'its record stays')
  } finally {
    await removeRepo(repo)
  }
})
