import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { leaveFolder, openInFolder } from '@openagt/sessions/folder'
import { nodeGitRunner } from '@openagt/git'
import type { ProjectRef } from '@openagt/plugins'
import { rpcHost } from '@openagt/ui/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import { checkout, COMMIT_IN_FOLDER_ASK, commit, discard, handoff, removeCheckout, worktree } from './server.js'

// What the dashboard shows and does of a session that works in the project's own folder (#2963), on real
// repositories. Whatever is done to the session, the folder keeps what it holds.

const git = nodeGitRunner()
const ID = '2026-12-20T10-00-00-000Z'
const IN_FOLDER = { 'git-branches': { worksIn: 'folder' as const } }

/** A project a person is in the middle of: on a branch of theirs, a file changed, one new, one staged, one git ignores. */
async function busyProject(): Promise<ProjectRef> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'in-folder-')))
  await git(['init', '-q', '-b', 'main'], dir)
  await git(['config', 'user.email', 't@t'], dir)
  await git(['config', 'user.name', 't'], dir)
  await writeFile(join(dir, 'README.md'), 'hi\n')
  await writeFile(join(dir, '.gitignore'), 'secret.env\n')
  await git(['add', '-A'], dir)
  await git(['commit', '-q', '-m', 'init'], dir)
  await git(['switch', '-q', '-c', 'my/work'], dir)
  await writeFile(join(dir, 'README.md'), 'hi, changed\n')
  await writeFile(join(dir, 'draft.md'), 'draft\n')
  await writeFile(join(dir, 'staged.md'), 'staged\n')
  await git(['add', 'staged.md'], dir)
  await writeFile(join(dir, 'secret.env'), 'KEY=1\n')
  return { id: 'p', name: 'p', dir }
}

/** All that must stay as it is: the branch out, the commits, the uncommitted files with their text, the ignored one, the branches there are. */
async function stateOf(dir: string): Promise<unknown> {
  return {
    status: await git(['status', '--porcelain', '--branch'], dir),
    head: await git(['rev-parse', 'HEAD'], dir),
    branches: await git(['branch', '--format=%(refname) %(objectname)'], dir),
    files: await Promise.all(['README.md', 'draft.md', 'staged.md', 'secret.env'].map(file => readFile(join(dir, file), 'utf8'))),
  }
}

test("discarding a session's changes and removing its checkout leave the project's folder it works in, and all it holds, as they are", async () => {
  const p = await busyProject()
  try {
    await openInFolder(p.dir, ID, git)
    const before = await stateOf(p.dir)
    const host = rpcHost({ root: p.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ options: IN_FOLDER })] }) })
    assert.equal((await discard(host, { sessionId: ID })).ok, false)
    assert.deepEqual(await checkout(host, { sessionId: ID }), { kept: false }, 'no checkout to remove')
    await removeCheckout(host, { sessionId: ID })
    assert.deepEqual(await stateOf(p.dir), before)
    // A record that does not say where the session worked: git in its own folder would act on the project's.
    const unsaid = rpcHost({ root: p.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary()] }) })
    assert.deepEqual(await discard(unsaid, { sessionId: ID }), { ok: false, error: 'This session no longer has a folder of its own to discard changes in.' })
    assert.deepEqual(await stateOf(p.dir), before)
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})

test("what a session in the project's folder leaves to do is what it changed there and did not commit, none of the person's own changes; one that changed nothing leaves nothing; Commit asks it for its own changes alone", async () => {
  const p = await busyProject()
  try {
    const said: unknown[] = []
    const host = rpcHost({ root: p.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ checkout: p.dir, options: IN_FOLDER })], steer: async (_run, line) => void said.push(line) }) })
    const pending = async () => (await handoff(host, { sessionId: ID }))?.pendingFiles

    // A leg that changed nothing: the person's changes are theirs.
    await openInFolder(p.dir, ID, git)
    assert.deepEqual([await pending(), (await worktree(host, { sessionId: ID }))?.checkout], [[], { path: p.dir, dirty: false }])
    await leaveFolder(p.dir, ID, git)
    assert.deepEqual(await pending(), [])

    // A leg that writes a new file and changes one of the person's: both said while it works, and once it ended.
    await openInFolder(p.dir, ID, git)
    await mkdir(join(p.dir, 'src'))
    await writeFile(join(p.dir, 'src', 'new.ts'), 'new\n')
    await writeFile(join(p.dir, 'draft.md'), 'draft, longer now\n')
    assert.deepEqual(await pending(), ['draft.md', 'src/new.ts'])
    assert.deepEqual((await worktree(host, { sessionId: ID }))?.checkout, { path: p.dir, dirty: true })
    await leaveFolder(p.dir, ID, git)
    // The person goes on with their own afterwards: it is not the session's.
    await writeFile(join(p.dir, 'later.md'), 'mine\n')
    const left = await handoff(host, { sessionId: ID })
    assert.deepEqual([left?.inFolder, left?.branch, left?.pendingFiles, left?.commits], [true, 'my/work', ['draft.md', 'src/new.ts'], []])
    assert.deepEqual(await commit(host, { sessionId: ID }), { ok: true })
    assert.deepEqual(said, [{ kind: 'message', text: COMMIT_IN_FOLDER_ASK }])

    await git(['add', 'src/new.ts', 'draft.md'], p.dir)
    await git(['commit', '-q', '-m', 'the session\'s'], p.dir)
    assert.deepEqual(await pending(), [], 'committed, nothing is left')
  } finally {
    await rm(p.dir, { recursive: true, force: true })
  }
})
