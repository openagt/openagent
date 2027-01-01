import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { addWorktree } from './worktree.js'
import { agentBranchName } from '@openagt/sessions/folder'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { START_FROM } from './start-from.js'
import { fakePlugins } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import type { SessionStatus, SessionSummary } from '@openagt/sessions'
import type { GitPlugin, PushedAs } from '@openagt/git/plugin'
import { checkout, commit, committing, discard, handoff, merge, pickStart, push, removeCheckout, setAside, startBranches, startedFrom, startPlaces, worktree } from './server.js'

// What the launcher's start menu reads and saves, against real repositories.

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' })

async function folder(prefix: string): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), prefix)))
}

test("the menu lists what origin has now, by asking origin: not the main branch, not this clone's old copies; and says so where origin cannot be read", async () => {
  const dir = await folder('git-branches-start-')
  const origin = await folder('git-branches-start-origin-')
  try {
    git(origin, 'init', '-q', '--bare', '-b', 'main')
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'first')
    git(dir, 'remote', 'add', 'origin', origin)
    git(dir, 'push', '-q', 'origin', 'main', 'main:agent-fix-it', 'main:feature/x', 'main:old')
    git(dir, 'fetch', '-q', 'origin')
    git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    git(origin, 'update-ref', '-d', 'refs/heads/old')
    // A branch only this clone has is no published one; holding commits main lacks, it is one of the folder's own to start from.
    git(dir, 'branch', 'mine')
    git(dir, 'checkout', '-q', '-b', 'never-pushed')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'mine alone')
    git(dir, 'checkout', '-q', 'main')
    const host = rpcHost({ root: dir })
    assert.deepEqual(await startBranches(host, {}), { branches: ['agent-fix-it', 'feature/x'], local: ['never-pushed'] })

    // Origin unread, the folder's own are still offered.
    git(dir, 'remote', 'set-url', 'origin', join(origin, 'nowhere'))
    assert.deepEqual(await startBranches(host, {}), { local: ['never-pushed'] })
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})

// The menu is offered only where the pick would be obeyed: a real repository, its branches changed one step at a time.
test('the menu names the two branches a session can start from only when the repository has a remote and the folder is on a branch; the pick saved is read with them', async () => {
  const dir = await folder('git-branches-places-')
  const host = rpcHost({ root: dir })
  try {
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'first')
    git(dir, 'checkout', '-q', '-b', 'my/work')
    assert.equal(await startPlaces(host, {}), null, 'no remote: one place to start from, nothing to pick')

    git(dir, 'remote', 'add', 'origin', 'https://example.com/x.git')
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'main')
    assert.deepEqual(await startPlaces(host, {}), { main: 'main', local: 'my/work' })

    git(dir, 'checkout', '-q', 'main')
    assert.deepEqual(await startPlaces(host, {}), { main: 'main', local: 'main' }, 'on the default branch itself: the local one may hold commits that are not pushed')

    git(dir, 'checkout', '-q', '--detach')
    assert.equal(await startPlaces(host, {}), null, 'the folder is on no branch')

    git(dir, 'checkout', '-q', 'main')
    assert.deepEqual(await pickStart(host, { pick: { kind: 'published', branch: 'feature/x' } }), { ok: true })
    assert.deepEqual(await startPlaces(host, {}), { main: 'main', local: 'main', pick: { kind: 'published', branch: 'feature/x' } })
    assert.equal(await startPlaces(rpcHost({ root: dir, project: async () => undefined }), {}), null, 'a session with no project starts from no branch')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a pick is saved for the project on this computer, the main branch by saving none, and a word that is no branch name is refused", async () => {
  const host = rpcHost()
  await host.settings.set(START_FROM, { other: { kind: 'local' } })
  assert.deepEqual(await pickStart(host, { pick: { kind: 'local' } }), { ok: true })
  assert.deepEqual(await host.settings.get(START_FROM), { other: { kind: 'local' }, project: { kind: 'local' } })
  assert.deepEqual(await pickStart(host, {}), { ok: true })
  assert.deepEqual(await host.settings.get(START_FROM), { other: { kind: 'local' } })
  assert.deepEqual(await pickStart(host, { pick: { kind: 'published', branch: '--upload-pack=x' } }), { ok: false, error: 'That is no branch to start from.' })
  // One of the folder's own branches, never pushed: kept by its name, as a branch of the folder's.
  assert.deepEqual(await pickStart(host, { pick: { kind: 'branch', branch: 'spike' } }), { ok: true })
  assert.deepEqual((await host.settings.get(START_FROM))['project'], { kind: 'branch', branch: 'spike' })
  assert.deepEqual(await pickStart(host, { pick: { kind: 'branch', branch: '--upload-pack=x' } }), { ok: false, error: 'That is no branch to start from.' })
  assert.deepEqual(await pickStart(rpcHost({ project: async () => undefined }), {}), { ok: false, error: 'A session with no project starts from no branch.' })
})

/** A project whose session `session1` kept its checkout, holding an uncommitted edit, beside an origin that has none of its work. */
async function keptCheckout(): Promise<{ dir: string; worktree: string; branch: string }> {
  const dir = await folder('git-branches-remove-')
  git(dir, 'init', '-q', '-b', 'main')
  await writeFile(join(dir, 'index.html'), '<h1>Hello, world!</h1>\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'init')
  git(dir, 'init', '-q', '--bare', join(dir, 'origin.git'))
  git(dir, 'remote', 'add', 'origin', join(dir, 'origin.git'))
  const { path, branch } = await addWorktree(dir, { sessionId: 'session1', branch: agentBranchName('session1') })
  await writeFile(join(path, 'index.html'), '<h1>Welcome!</h1>\n')
  return { dir, worktree: path, branch }
}

const ENDED = async () => [sessionSummary({ id: 'session1' })]

test('Remove worktree keeps a checkout holding uncommitted work, and says so; one whose agent committed goes, its branch kept, nothing pushed (#982)', async () => {
  const at = await keptCheckout()
  const host = rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: ENDED }) })
  try {
    assert.equal((await checkout(host, { sessionId: 'session1' })).kept, true)
    const kept = await removeCheckout(host, { sessionId: 'session1' })
    assert.equal(kept.ok, false)
    assert.match(kept.ok === false ? kept.error : '', /uncommitted work/)
    assert.match(await readFile(join(at.worktree, 'index.html'), 'utf8'), /Welcome!/, 'the edit is still in the checkout, uncommitted')

    git(at.worktree, 'add', '-A')
    git(at.worktree, 'commit', '-q', '-m', 'work')
    assert.deepEqual(await removeCheckout(host, { sessionId: 'session1' }), { ok: true, said: 'Removed the worktree.' })
    assert.match(git(at.dir, 'show', `${at.branch}:index.html`), /Welcome!/, 'the committed edit survived on the session branch')
    await assert.rejects(() => stat(at.worktree), 'the checkout is gone')
    assert.throws(() => git(at.dir, 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${at.branch}`), 'and nothing reached the remote')
    assert.equal((await checkout(host, { sessionId: 'session1' })).kept, false, 'nothing left to offer')
  } finally {
    await rm(at.dir, { recursive: true, force: true })
  }
})

test('the presses refuse a session still going, an id that is no session, and a session with no checkout, touching nothing', async () => {
  const at = await keptCheckout()
  try {
    const going = rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ status: 'working' })] }) })
    for (const press of [removeCheckout, discard, merge]) {
      const refused = await press(going, { sessionId: 'session1' })
      assert.equal(refused.ok, false)
      assert.match(refused.ok === false ? refused.error : '', /still working/)
    }
    assert.equal((await checkout(going, { sessionId: 'session1' })).kept, false)
    assert.match(await readFile(join(at.worktree, 'index.html'), 'utf8'), /Welcome!/, 'the worktree is untouched')
    const host = rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: ENDED }) })
    for (const press of [removeCheckout, discard, merge]) assert.deepEqual(await press(host, { sessionId: '../../etc' }), { ok: false, error: 'Unknown session.' })
    const none = await removeCheckout(host, { sessionId: 'nosuchrun' })
    assert.match(none.ok === false ? none.error : '', /no checkout for agent nosuchrun/)
  } finally {
    await rm(at.dir, { recursive: true, force: true })
  }
})

test('Discard puts the changed files back as the branch has them and deletes the new ones; the branch and its commits stay', async () => {
  const at = await keptCheckout()
  const host = rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: ENDED }) })
  try {
    await writeFile(join(at.worktree, 'new.txt'), 'new\n')
    assert.deepEqual(await discard(host, { sessionId: 'session1' }), { ok: true, said: 'Discarded the uncommitted changes.' })
    assert.match(await readFile(join(at.worktree, 'index.html'), 'utf8'), /Hello, world!/)
    await assert.rejects(() => stat(join(at.worktree, 'new.txt')))
    assert.equal(git(at.worktree, 'branch', '--show-current').trim(), at.branch)
    // An agent stopped in the middle of a commit leaves git's lock: git's reason is said, not the command and all it printed.
    await writeFile(join(git(at.worktree, 'rev-parse', '--absolute-git-dir').trim(), 'index.lock'), '')
    const locked = await discard(host, { sessionId: 'session1' })
    assert.match(locked.ok ? '' : locked.error, /^Could not discard the changes: fatal: Unable to create '[^']+index\.lock': File exists\.$/)
  } finally {
    await rm(at.dir, { recursive: true, force: true })
  }
})

test('Discard of commits never pushed keeps them all and writes their last one on the record as set aside; a commit made since is new work', async () => {
  const at = await keptCheckout()
  try {
    git(at.worktree, 'add', '-A')
    git(at.worktree, 'commit', '-q', '-m', 'welcome')
    const tip = git(at.worktree, 'rev-parse', 'HEAD').trim()
    const recorded: unknown[] = []
    let kept: string[] = []
    const host = rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ branch: at.branch, facts: { 'git-branches': { setAside: kept } } })], record: async (_run, facts) => {
        recorded.push(facts)
        kept = facts['git-branches']?.setAside ?? kept
      } }) })
    assert.equal((await handoff(host, { sessionId: 'session1' }))?.setAside, undefined)
    assert.deepEqual(await setAside(host, { sessionId: 'session1' }), { ok: true, said: 'Discarded. The branch is kept.' })
    assert.deepEqual(recorded, [{ 'git-branches': { setAside: [tip] } }])
    // Nothing of it went: the branch is where it was, and its read says it is set aside.
    assert.equal(git(at.dir, 'rev-parse', at.branch).trim(), tip)
    assert.equal((await handoff(host, { sessionId: 'session1' }))?.setAside, true)
    // Pressed again on the same work, the record is left as it is.
    await setAside(host, { sessionId: 'session1' })
    assert.equal(recorded.length, 1)
    // A commit made since is new work: not set aside, and its own discard is kept beside the first.
    await writeFile(join(at.worktree, 'more.txt'), 'more\n')
    git(at.worktree, 'add', '-A')
    git(at.worktree, 'commit', '-q', '-m', 'more')
    const next = git(at.worktree, 'rev-parse', 'HEAD').trim()
    assert.equal((await handoff(host, { sessionId: 'session1' }))?.setAside, undefined)
    await setAside(host, { sessionId: 'session1' })
    assert.deepEqual(recorded[1], { 'git-branches': { setAside: [tip, next] } })
  } finally {
    await rm(at.dir, { recursive: true, force: true })
  }
})

test('Discard is refused for a session still going, and for one with no commits of its own, writing nothing', async () => {
  const at = await keptCheckout()
  const recorded: unknown[] = []
  try {
    const going = rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ status: 'working', branch: at.branch })], record: async (_run, facts) => void recorded.push(facts) }) })
    assert.deepEqual(await setAside(going, { sessionId: 'session1' }), { ok: false, error: 'This session is still working: stop it first.' })
    const empty = rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ branch: at.branch })], record: async (_run, facts) => void recorded.push(facts) }) })
    assert.deepEqual(await setAside(empty, { sessionId: 'session1' }), { ok: false, error: 'This session has no commits to discard.' })
    assert.deepEqual(recorded, [])
  } finally {
    await rm(at.dir, { recursive: true, force: true })
  }
})

test('Merge on a project with no remote says what it merged into, so the bar says it where its press was', async () => {
  const dir = await folder('git-branches-merge-')
  try {
    git(dir, 'init', '-q', '-b', 'main')
    await writeFile(join(dir, 'index.html'), '<h1>Hello, world!</h1>\n')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'init')
    const { path, branch } = await addWorktree(dir, { sessionId: 'session1', branch: agentBranchName('session1') })
    await writeFile(join(path, 'index.html'), '<h1>Welcome!</h1>\n')
    git(path, 'commit', '-q', '-am', 'work')
    const recorded: unknown[] = []
    const host = rpcHost({ root: dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ branch })], record: async (_run, facts) => void recorded.push(facts) }) })
    assert.deepEqual(await merge(host, { sessionId: 'session1' }), { ok: true, said: 'Merged into main.' })
    assert.match(git(dir, 'show', 'main:index.html'), /Welcome!/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("a session says the branch it started from as its record vouches for it, and the one it works on", async () => {
  const dir = await folder('git-branches-started-')
  const origin = await folder('git-branches-started-origin-')
  const said = ({ baseCommit, ...session }: Partial<SessionSummary> & { baseCommit?: string }) =>
    startedFrom(rpcHost({ root: dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary({ ...session, ...(baseCommit !== undefined ? { facts: { 'git-branches': { baseCommit } } } : {}) })] }) }), { sessionId: 'session1' })
  try {
    git(origin, 'init', '-q', '--bare', '-b', 'trunk')
    git(dir, 'init', '-q', '-b', 'trunk')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'first')
    git(dir, 'remote', 'add', 'origin', origin)
    git(dir, 'push', '-q', 'origin', 'trunk')
    git(dir, 'fetch', '-q', 'origin')
    git(dir, 'remote', 'set-head', 'origin', 'trunk')
    // Told one, by its name, or origin's copy of one: the name on its record, whatever origin's default is.
    assert.deepEqual(await said({ base: 'feature/x', baseCommit: 'abc', branch: 'agent-fix' }), { from: 'feature/x', on: 'agent-fix' })
    assert.deepEqual(await said({ base: 'origin/feature/x' }), { from: 'feature/x' })
    // It made its own branch and was told none: origin's default branch, by the name it has in the clone; not the branch the folder is on.
    git(dir, 'checkout', '-q', '-b', 'mine')
    assert.deepEqual(await said({ baseCommit: 'abc', branch: 'agent-fix' }), { from: 'trunk', on: 'agent-fix' })
    // Nothing to vouch for it, an old record or a session given a branch that exists: no name.
    assert.deepEqual(await said({ branch: 'agent-fix' }), { on: 'agent-fix' })
    assert.deepEqual(await startedFrom(rpcHost({ root: dir }), { sessionId: '../x' }), {})
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})

test('Commit asks the session, and the bar says it is committing while the session works on that ask; once the session is seen ended the ask is forgotten', async () => {
  let status: SessionStatus = 'done'
  const said: string[] = []
  const host = rpcHost({ root: tmpdir(), plugins: pluginsWithSessions({ list: async () => [sessionSummary({ status })], steer: async (_run, line) => void said.push(line.kind === 'message' ? line.text : '') }) })
  assert.equal(await committing(host, { sessionId: 'session1' }), false, 'nothing asked: nothing said')
  assert.deepEqual(await commit(host, { sessionId: 'session1' }), { ok: true })
  assert.deepEqual(said, ['Commit your work.'])
  status = 'working'
  assert.equal(await committing(host, { sessionId: 'session1' }), true)
  assert.equal(await committing(host, { sessionId: 'session2' }), false, 'another session was not asked')
  status = 'done'
  assert.equal(await committing(host, { sessionId: 'session1' }), false)
  status = 'working'
  assert.equal(await committing(host, { sessionId: 'session1' }), false, 'a later turn of the session is no commit asked')
})

test('Commit pressed again before the session began on it, here or in another tab, asks it once; once that turn ended, it asks again', async () => {
  let session: Partial<SessionSummary> = { status: 'done', promptedAt: new Date(Date.now() - 60_000).toISOString() }
  const said: string[] = []
  const host = rpcHost({ root: tmpdir(), plugins: pluginsWithSessions({ list: async () => [sessionSummary(session)], steer: async (_run, line) => void said.push(line.kind === 'message' ? line.text : '') }) })
  const press = () => commit(host, { sessionId: 'session3' })
  assert.deepEqual(await Promise.all([press(), press()]), [{ ok: true }, { ok: true }])
  // Another tab asks what the bar says before the session is at work: the ask is not forgotten.
  assert.equal(await committing(host, { sessionId: 'session3' }), false)
  assert.deepEqual(await press(), { ok: true })
  assert.equal(said.length, 1)
  await new Promise(resolve => setTimeout(resolve, 5))
  session = { status: 'done', promptedAt: new Date().toISOString() }
  assert.deepEqual(await press(), { ok: true })
  assert.equal(said.length, 2)
})

test("where a session works: its checkout, its branch and whether it holds uncommitted changes; with no checkout git can read, the branch its record names, never the project's own", async () => {
  const at = await keptCheckout()
  const found = async () => [sessionSummary({ status: 'working', checkout: at.worktree, branch: 'agent-recorded' })]
  try {
    assert.deepEqual(await worktree(rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: found }) }), { sessionId: 'session1' }), { checkout: { path: at.worktree, dirty: true }, branch: at.branch })
    git(at.worktree, 'add', '-A')
    git(at.worktree, 'commit', '-q', '-m', 'work')
    assert.deepEqual(await worktree(rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: found }) }), { sessionId: 'session1' }), { checkout: { path: at.worktree, dirty: false }, branch: at.branch })
    // A checkout being removed: its folder is there, its `.git` is not, and git would read the project's.
    await rm(join(at.worktree, '.git'))
    assert.deepEqual(await worktree(rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: found }) }), { sessionId: 'session1' }), { branch: 'agent-recorded' })
    assert.deepEqual(await worktree(rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary()] }) }), { sessionId: 'session1' }), {}, 'a record that names no branch')
    assert.equal(await worktree(rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: async () => [] }) }), { sessionId: 'session1' }), null, 'a session its host does not know')
    assert.equal(await worktree(rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: found }) }), { sessionId: '../../etc' }), null, 'an id that would climb out of a folder')
  } finally {
    await rm(at.dir, { recursive: true, force: true })
  }
})

test("what a session's branch holds, off its record: its commits and files from where its work began; a landed session by the commit its record kept; a branch gone because it changed nothing", async () => {
  const at = await keptCheckout()
  try {
    git(at.worktree, 'add', '-A')
    git(at.worktree, 'commit', '-q', '-m', 'welcome')
    const start = git(at.dir, 'rev-parse', 'main').trim()
    const tip = git(at.worktree, 'rev-parse', 'HEAD').trim()
    const read = (session: Partial<SessionSummary>) => handoff(rpcHost({ root: at.dir, plugins: pluginsWithSessions({ list: async () => [sessionSummary(session)] }) }), { sessionId: 'session1' })
    const held = await read({ branch: at.branch, facts: { 'git-branches': { baseCommit: start } } })
    assert.deepEqual([held?.branch, held?.exists, held?.commits.map(commit => commit.subject), held?.files.map(file => file.path), held?.insertions, held?.deletions, held?.empty, held?.landed], [at.branch, true, ['welcome'], ['index.html'], 1, 1, false, undefined])
    assert.equal(held?.commits[0]?.short, tip.slice(0, 7))
    // Landed: its branch went, and what it held is read by the commit its record kept.
    const landed = await read({ facts: { 'git-branches': { landed: tip, baseCommit: start } } })
    assert.deepEqual([landed?.landed, landed?.commits.length], [true, 1])
    // Gone with the checkout of a session that changed nothing: said as that, not as lost work.
    assert.equal((await read({ branch: 'agent-gone', computer: hostname() }))?.unchanged, true)
    assert.equal((await read({ branch: 'agent-gone', computer: 'another' }))?.unchanged, undefined, "another computer's session may have its branch there")
    assert.equal(await read({}), null, 'a session with neither a branch nor a landed commit')
  } finally {
    await rm(at.dir, { recursive: true, force: true })
  }
})

test("Publish branch goes where the module answering for origin's git host pushes it, as its Open PR does (an account's fork), with its refusal; with none answering, to origin", async () => {
  const dir = await folder('git-branches-push-')
  const origin = await folder('git-branches-push-origin-')
  try {
    git(origin, 'init', '-q', '--bare', '-b', 'main')
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'first')
    git(dir, 'remote', 'add', 'origin', origin)
    git(dir, 'branch', 'agent-x')
    const asked: string[] = []
    const pressed = (answer: PushedAs | undefined) =>
      push(
        rpcHost({ root: dir, plugins: pluginsWithSessions<GitPlugin>({ list: async () => [sessionSummary({ branch: 'agent-x' })] }, { git: { accounts: { push: async (at, branch) => (asked.push(`${at} ${branch}`), answer) } } }) }),
        { sessionId: 'r1' },
      )
    const onOrigin = () => git(origin, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').trim()
    assert.deepEqual(await pressed({ ok: true, fork: 'brillout-agent/vike' }), { ok: true, said: 'Pushed to brillout-agent/vike.' })
    assert.deepEqual(asked, [`${dir} agent-x`])
    assert.equal(onOrigin(), '', 'pushed by the module, not to origin')
    const refused = 'your GitHub account cannot write to vikejs/vike, and its fork could not be made ready: HTTP 403'
    assert.deepEqual(await pressed({ ok: false, error: refused }), { ok: false, error: `Could not push the branch: ${refused}` })
    assert.equal(onOrigin(), '')
    assert.deepEqual(await pressed(undefined), { ok: true, said: 'Pushed.' })
    assert.equal(onOrigin(), 'agent-x')
  } finally {
    await rm(dir, { recursive: true, force: true })
    await rm(origin, { recursive: true, force: true })
  }
})
