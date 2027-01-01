import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { scratchFolder } from '@openagt/sessions/folder'
import { sessionsHome } from '@openagt/local-data'
import type { SessionSummary } from '@openagt/sessions'
import type { RpcHost } from '@openagt/ui/rpc'
import { memorySettings } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import * as server from './server.js'

const SETTINGS = memorySettings()

let dir: string
let root: string
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** The host for the project at `root` whose sessions are known so. */
const host = (sessions: Record<string, Partial<SessionSummary>> = {}): RpcHost =>
  rpcHost({ settings: SETTINGS, root, plugins: pluginsWithSessions({ list: async (_project, wanted) => (wanted?.ids ?? []).flatMap(id => (sessions[id] ? [sessionSummary({ id, ...sessions[id] })] : [])) }) })
/** A call of function `name`, with an input as a page may send it: anything. */
const read = (name: 'project' | 'tree' | 'content' | 'copies', input: Record<string, unknown>, sessions?: Record<string, Partial<SessionSummary>>) => server[name](host(sessions), input as never)

before(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'files-server-')))
  root = join(dir, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', root])
  git(root, 'config', 'user.email', 't@t')
  git(root, 'config', 'user.name', 't')
  await writeFile(join(root, 'a.txt'), 'a\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'base')
  // The person's own edit in the project folder, and a new file.
  await writeFile(join(root, 'a.txt'), 'mine\n')
  await writeFile(join(root, 'new.txt'), 'new\n')
})
after(() => rm(dir, { recursive: true, force: true }))

test('the project read lists the files in its folder, changed or not', async () => {
  assert.deepEqual(await read('project', {}), ['a.txt', 'new.txt'])
})

test('a file without a session is the project folder’s', async () => {
  assert.equal(((await read('content', { path: 'a.txt' })) as { text: string }).text, 'mine')
  assert.equal(((await read('content', { path: 'new.txt' })) as { text: string }).text, 'new')
  assert.equal(await read('content', { path: '../outside' }), null)
})

test('a session’s tree and files are its own checkout’s', async () => {
  const checkout = join(dir, 'wt')
  git(root, 'worktree', 'add', '-q', '-b', 'agent-x', checkout)
  await writeFile(join(checkout, 'b.txt'), 'b\n')
  const sessions = { 'session-x': { checkout } }
  assert.deepEqual(await read('tree', { sessionId: 'session-x' }, sessions), { source: 'checkout', files: ['a.txt', 'b.txt'] })
  assert.equal(((await read('content', { sessionId: 'session-x', path: 'a.txt' }, sessions)) as { text: string }).text, 'a', 'the session’s copy, not the person’s edit in the project folder')
})

test('a tree read for a session the host does not know yet is starting, from the project HEAD; a read naming no session is gone', async () => {
  assert.deepEqual(await read('tree', { sessionId: 'session-unknown' }), { source: 'starting', files: ['a.txt'] })
  assert.deepEqual(await read('tree', {}), { source: 'gone' })
})

test('a file whose name begins with a space is listed by its own name, and opens', async () => {
  await writeFile(join(root, ' spaced.txt'), 'spaced\n')
  assert.ok(((await read('project', {})) as string[]).includes(' spaced.txt'))
  assert.equal(((await read('content', { path: ' spaced.txt' })) as { text: string }).text, 'spaced')
})

test('a session’s scratch folder is read beside its copies while it holds a file, its files and its size, and its files open; nothing outside it does', async () => {
  const id = '2026-12-10T00-00-00-000Z'
  const scratch = scratchFolder(sessionsHome(), id)
  try {
    await mkdir(scratch, { recursive: true })
    assert.deepEqual(await read('copies', { sessionId: id }), { project: 'repo', copies: [] }, 'an empty one is not shown')
    await mkdir(join(scratch, 'shots'), { recursive: true })
    await writeFile(join(scratch, 'shots', 'home.png'), 'png')
    await writeFile(join(scratch, 'notes.txt'), 'scratch notes\n')
    await symlink(join(root, 'a.txt'), join(scratch, 'out.txt'))
    const answer = (await read('copies', { sessionId: id })) as { scratch?: { files: string[]; bytes?: number } }
    assert.deepEqual(answer.scratch?.files, ['notes.txt', 'shots/home.png'], 'a link is not followed')
    assert.ok((answer.scratch?.bytes ?? 0) > 0)
    assert.equal(((await read('content', { sessionId: id, repo: 'tmp', path: 'notes.txt' })) as { text: string }).text, 'scratch notes')
    assert.deepEqual(await read('content', { sessionId: id, repo: 'tmp', path: 'out.txt' }), { path: 'out.txt', text: '', truncated: false, binary: false, link: join(root, 'a.txt') }, 'a link out of it says where it points, and nothing of what is there is read')
    assert.equal(await read('content', { sessionId: '..', repo: 'tmp', path: 'notes.txt' }), null)
  } finally {
    await rm(join(sessionsHome(), id), { recursive: true, force: true })
  }
})
