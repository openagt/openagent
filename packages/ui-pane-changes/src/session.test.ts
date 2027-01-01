import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import type { GitPlugin } from '@openagt/git/plugin'
import type { SessionSummary } from '@openagt/sessions'
import type { RpcHost } from '@openagt/ui/rpc'
import { fakePlugins, memorySettings } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import { readSessionChanges as readChanges, readSessionCommitChanges as readCommitChanges, readSessionCommitFileDiff, readSessionCommits, readSessionFileDiff, resolveSessionWork, resolveCopyWork, type ChangesRead, type FileMark } from './session.js'

const SETTINGS = memorySettings()

/** Marks without their line counts: what most cases here are about. One case checks the counts. */
const plain = (marks: Record<string, FileMark>): Record<string, FileMark> => Object.fromEntries(Object.entries(marks).map(([path, { status, committed }]) => [path, { status, committed }]))
const readSessionChanges = async (...args: Parameters<typeof readChanges>): Promise<ChangesRead> => {
  const read = await readChanges(...args)
  return 'changes' in read ? { ...read, changes: plain(read.changes) } : read
}
const readSessionCommitChanges = async (...args: Parameters<typeof readCommitChanges>) => {
  const marks = await readCommitChanges(...args)
  return marks && plain(marks)
}

let dir: string
let root: string
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

/** What a test says of a session: its summary, with what its record keeps of its branch beside it, on this computer unless it names another. */
type Said = Partial<Omit<SessionSummary, 'pr'>> & { pr?: { number: number }; baseCommit?: string; landed?: string }
const session = ({ pr, baseCommit, landed, ...said }: Said): SessionSummary =>
  sessionSummary({
    ...said,
    // A record keeps its request's address beside its number.
    ...(pr ? { pr: { ...pr, url: `https://github.com/o/r/pull/${pr.number}` } } : {}),
    facts: { 'git-branches': { ...(baseCommit !== undefined ? { baseCommit } : {}), ...(landed !== undefined ? { landed } : {}) } },
  })

/** The host for a session that has a checkout at `path`, and the record given, when one is. */
const inCheckout = (path: string, record?: { baseCommit?: string }): RpcHost =>
  rpcHost({ settings: SETTINGS, root, plugins: pluginsWithSessions({ list: async () => [session({ checkout: path, ...record })] }) })

/** A pull request on a session's branch, as the git host answers it. */
type Pr = { number: number; mergeCommit?: string } & Record<string, unknown>

/** The host for a session with no checkout, the given record, and the given pull requests on its branch. */
function deps(agent: Said, prs: { value?: Pr[]; pending?: boolean } = {}): RpcHost {
  return rpcHost({ settings: SETTINGS, root, plugins: pluginsWithSessions<GitPlugin>({ list: async () => [session(agent)] }, { git: { accounts: {
      mergeCommit: async (_dir, _branch, number) => {
        if (prs.pending && prs.value === undefined) return { pending: true }
        const pr = prs.value?.find(pr => pr.number === number)
        return pr?.mergeCommit ? { pending: false, commit: pr.mergeCommit, ...(typeof pr['headRefOid'] === 'string' ? { head: pr['headRefOid'] } : {}) } : { pending: false }
      },
    } } }) })
}

/** Where the session with no checkout that `host` describes has its work. */
const resolve = (host: RpcHost) => resolveSessionWork(host, 'session-x', undefined, 'this-computer')

/** Commit a change on the current branch of `cwd`: files written, files removed. */
function commit(cwd: string, message: string, write: Record<string, string>, remove: string[] = []): string {
  for (const [path, text] of Object.entries(write)) execFileSync('sh', ['-c', `mkdir -p "$(dirname '${path}')" && printf '%s' '${text}' > '${path}'`], { cwd })
  for (const path of remove) git(cwd, 'rm', '-q', path)
  git(cwd, 'add', '-A')
  git(cwd, 'commit', '-q', '-m', message)
  return git(cwd, 'rev-parse', 'HEAD')
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agent-changes-'))
  root = join(dir, 'repo')
  execFileSync('git', ['init', '-q', '-b', 'main', root])
  git(root, 'config', 'user.email', 't@t')
  git(root, 'config', 'user.name', 't')
  commit(root, 'base', { 'a.txt': 'a\n', 'c.txt': 'c\n', 'src/d.txt': 'd\n' })
})
after(() => rm(dir, { recursive: true, force: true }))

test('a live checkout marks committed and uncommitted changes apart, the uncommitted mark winning', async () => {
  const path = join(dir, 'wt-live')
  git(root, 'worktree', 'add', '-q', '-b', 'agent-live', path)
  commit(path, 'work', { 'a.txt': 'a2\n', 'b.txt': 'b\n' }, ['c.txt'])
  await writeFile(join(path, 'b.txt'), 'b edited\n')
  await writeFile(join(path, 'src/d.txt'), 'd2\n')
  await writeFile(join(path, 'e.txt'), 'new\n')

  const at = await resolveSessionWork(inCheckout(path), 'session-live')
  assert.equal(at.source, 'checkout')
  const read = await readSessionChanges(root, at)
  assert.equal(read.source, 'checkout')
  if (read.source !== 'checkout') return
  assert.deepEqual(read.changes, {
    'a.txt': { status: 'modified', committed: true },
    'b.txt': { status: 'modified', committed: false },
    'c.txt': { status: 'deleted', committed: true },
    'e.txt': { status: 'untracked', committed: false },
    'src/d.txt': { status: 'modified', committed: false },
  })

  const committed = await readSessionFileDiff(root, at, 'a.txt')
  assert.match(committed?.patch ?? '', /-a\n\+a2/, 'a committed file diffs from the fork point')
  const pending = await readSessionFileDiff(root, at, 'src/d.txt')
  assert.match(pending?.patch ?? '', /-d\n\+d2/, 'an uncommitted file diffs against its last commit')
  assert.equal(await readSessionFileDiff(root, at, 'README.md'), null)
})

test("a session in the project's own folder shows what is not committed there, and none of the commits of the branch it is on", async () => {
  const path = join(dir, 'wt-folder')
  git(root, 'worktree', 'add', '-q', '-b', 'my-work', path)
  commit(path, 'the person’s commit', { 'a.txt': 'a2\n' })
  await writeFile(join(path, 'b.txt'), 'b\n')
  await writeFile(join(path, 'src/d.txt'), 'd2\n')
  const host = rpcHost({ settings: SETTINGS, root: path, plugins: pluginsWithSessions({ list: async () => [session({ checkout: path, options: { 'git-branches': { worksIn: 'folder' } } })] }) })
  const at = await resolveSessionWork(host, 'session-folder')
  assert.deepEqual(at, { source: 'folder', path })
  assert.deepEqual(await readSessionChanges(path, at), { source: 'folder', changes: { 'b.txt': { status: 'untracked', committed: false }, 'src/d.txt': { status: 'modified', committed: false } } })
  assert.match((await readSessionFileDiff(path, at, 'src/d.txt'))?.patch ?? '', /-d\n\+d2/)
  assert.equal(await readSessionFileDiff(path, at, 'a.txt'), null)
})

test('with no checkout, the local branch is read by ref', async () => {
  git(root, 'branch', 'agent-local', 'main')
  const path = join(dir, 'wt-local')
  git(root, 'worktree', 'add', '-q', path, 'agent-local')
  commit(path, 'work', { 'a.txt': 'local\n', 'f.txt': 'f\n' }, ['src/d.txt'])
  git(root, 'worktree', 'remove', path)

  const at = await resolve(deps({ branch: 'agent-local' }))
  assert.equal(at.source, 'branch')
  const read = await readSessionChanges(root, at)
  assert.deepEqual(read, {
    source: 'branch',
    branch: 'agent-local',
    changes: {
      'a.txt': { status: 'modified', committed: true },
      'f.txt': { status: 'added', committed: true },
      'src/d.txt': { status: 'deleted', committed: true },
    },
    merged: false,
  })
  assert.match((await readSessionFileDiff(root, at, 'a.txt'))?.patch ?? '', /-a\n\+local/)
  assert.equal(await readSessionFileDiff(root, at, '../x'), null, 'an unsafe path is refused')
})

test('a branch only origin holds is read from its remote-tracking ref', async () => {
  git(root, 'branch', 'agent-remote', 'main')
  const path = join(dir, 'wt-remote')
  git(root, 'worktree', 'add', '-q', path, 'agent-remote')
  const tip = commit(path, 'work', { 'g.txt': 'g\n' })
  git(root, 'worktree', 'remove', path)
  git(root, 'update-ref', 'refs/remotes/origin/agent-remote', tip)
  git(root, 'branch', '-q', '-D', 'agent-remote')

  const read = await readSessionChanges(root, await resolve(deps({ branch: 'agent-remote' })))
  assert.equal(read.source, 'branch')
  if (read.source === 'branch') assert.deepEqual(read.changes, { 'g.txt': { status: 'added', committed: true } })
})

test('once the branch is gone, the squash commit its pull request merged as is read', async () => {
  git(root, 'checkout', '-q', 'main')
  const squash = commit(root, 'squash (#5)', { 'h.txt': 'h\n', 'a.txt': 'squashed\n' })

  const at = await resolve(deps({ branch: 'agent-squash', pr: { number: 5 } }, { value: [{ number: 5, url: 'u', state: 'MERGED', title: '', mergeCommit: squash }] }))
  assert.deepEqual(at, { source: 'merge', number: 5, ref: squash, base: git(root, 'rev-parse', `${squash}^1`) })
  const read = await readSessionChanges(root, at)
  assert.equal(read.source, 'merge')
  if (read.source === 'merge') {
    assert.equal(read.number, 5)
    assert.deepEqual(read.changes, { 'a.txt': { status: 'modified', committed: true }, 'h.txt': { status: 'added', committed: true } })
  }
})

test('a branch the default branch already contains (a true merge) reads its merge commit instead', async () => {
  git(root, 'checkout', '-q', '-b', 'agent-merged')
  commit(root, 'work', { 'i.txt': 'i\n' })
  git(root, 'checkout', '-q', 'main')
  git(root, 'merge', '-q', '--no-ff', '-m', 'merge (#6)', 'agent-merged')
  const merge = git(root, 'rev-parse', 'HEAD')

  const pr = { value: [{ number: 6, url: 'u', state: 'MERGED', title: '', mergeCommit: merge }] }
  const read = await readSessionChanges(root, await resolve(deps({ branch: 'agent-merged', pr: { number: 6 } }, pr)))
  assert.equal(read.source, 'merge')
  if (read.source === 'merge') assert.deepEqual(read.changes, { 'i.txt': { status: 'added', committed: true } })

  const noPr = await resolve(deps({ branch: 'agent-merged' }))
  assert.equal(noPr.source, 'branch', 'with no merge commit to read, the branch still answers')
})

/** A session that finished on this computer. */
const endedHere: Said = { status: 'done', computer: 'this-computer' }

test('a session that finished here with no checkout, no branch and no pull request changed nothing', async () => {
  const at = await resolve(deps({ ...endedHere, branch: 'agent-committed-nothing' }))
  assert.deepEqual(at, { source: 'unchanged' })
  assert.deepEqual(await readSessionChanges(root, at), { source: 'unchanged', changes: {} })
  assert.equal(await readSessionFileDiff(root, at, 'a.txt'), null, 'nothing changed, so nothing diffs')
  // A session that failed here was ended by its own tool too: its branch went with its checkout only because it held nothing.
  assert.deepEqual(await resolve(deps({ status: 'failed', computer: 'this-computer', branch: 'agent-failed-before-work' })), at)
})

test('no checkout, no branch and no merge commit on this computer: gone', async () => {
  assert.deepEqual(await resolve(deps({ status: 'done', computer: 'other-computer', branch: 'agent-never-pushed' })), { source: 'gone' }, 'a session from another computer: its branch may just not be here')
  for (const status of ['waiting'] as const) {
    assert.deepEqual(await resolve(deps({ status, computer: 'this-computer', branch: 'agent-renamed-away' })), { source: 'gone' }, `a ${status} session: its record may not name its branch's last name`)
  }
  assert.deepEqual(await resolve(deps({ status: 'done' })), { source: 'gone' }, 'a session that names no computer')
  const unfetched = { value: [{ number: 7, url: 'u', state: 'MERGED', title: '', mergeCommit: 'f'.repeat(40) }] }
  assert.deepEqual(await resolve(deps({ ...endedHere, branch: 'agent-gone', pr: { number: 7 } }, unfetched)), { source: 'gone' }, 'a merge commit this computer has not fetched')
  const other = { value: [{ number: 8, url: 'u', state: 'MERGED', title: '', mergeCommit: git(root, 'rev-parse', 'HEAD') }] }
  assert.deepEqual(await resolve(deps({ ...endedHere, branch: 'agent-gone', pr: { number: 7 } }, other)), { source: 'gone' }, 'another pull request on the branch is not this session’s')
  assert.deepEqual(await readSessionChanges(root, { source: 'gone' }), { source: 'gone' })
})

test('a session starting here has changed nothing yet; one running elsewhere is pending', async () => {
  const unknown: RpcHost = rpcHost({ settings: SETTINGS, root, plugins: pluginsWithSessions({ list: async () => [] }) })
  assert.deepEqual(await resolve(unknown), { source: 'starting' }, 'the page opened before the session wrote its record')
  assert.deepEqual(await resolve(deps({ status: 'working', computer: 'this-computer' })), { source: 'starting' }, 'recorded, its checkout not made yet')
  assert.deepEqual(await resolve(deps({ status: 'working', computer: 'other-computer', branch: 'agent-not-here' })), { source: 'pending' }, 'running elsewhere, its branch not here yet')
  assert.deepEqual(await readSessionChanges(root, { source: 'starting' }), { source: 'starting', changes: {} })
})

test('a session whose record names a branch to start from that is not here is pending: it will fail on it, and a later read says so', async () => {
  const recorded = (record: Said): RpcHost =>
  rpcHost({ settings: SETTINGS, root, plugins: pluginsWithSessions({ list: async () => [session(record)] }) })
  assert.deepEqual(await resolve(recorded({ status: 'working', computer: 'this-computer', base: 'main' })), { source: 'starting' })
  assert.deepEqual(await resolve(recorded({ status: 'working', computer: 'this-computer', base: 'deleted-branch' })), { source: 'pending' })
  assert.deepEqual(await resolve(recorded({ status: 'working', computer: 'other-computer', base: 'main' })), { source: 'pending' }, 'starting elsewhere: that computer’s branch, not this one’s')
})

test('a checkout reclaimed since it was listed is no source: its branch is read, else pending, never an empty list or a start', async () => {
  const gone = join(dir, 'reclaimed-checkout')
  const withGone = (record: Said): RpcHost =>
  rpcHost({ settings: SETTINGS, root, plugins: pluginsWithSessions({ list: async () => [session({ checkout: gone, ...record })] }) })
  assert.deepEqual(await resolve(withGone({ status: 'working', computer: 'this-computer' })), { source: 'pending' }, 'its record not caught up: it ended, it is not starting')
  git(root, 'branch', '-f', 'agent-reclaimed', 'HEAD')
  commit(root, 'on main after', { 'after.txt': 'x\n' })
  git(root, 'branch', '-f', 'agent-reclaimed', 'HEAD~1')
  assert.equal((await resolve(withGone({ status: 'working', computer: 'this-computer', branch: 'agent-reclaimed' }))).source, 'branch', 'its branch, once named')
})

test('while the pull request is being looked up, the answer is pending', async () => {
  assert.deepEqual(await resolve(deps({ branch: 'agent-gone', pr: { number: 7 } }, { pending: true })), { source: 'pending' })
})

test('a session started from another session’s branch is measured from the commit its own work begins at: in its checkout, on its branch, and once it is landed and its branch gone', async () => {
  git(root, 'checkout', '-q', 'main')
  // A main agent's branch with work of its own, and a subagent's started from it.
  const mainPath = join(dir, 'wt-main-agent')
  git(root, 'worktree', 'add', '-q', '-b', 'agent-main-agent', mainPath, 'main')
  const start = commit(mainPath, 'the main agent’s work', { 'plan.txt': 'plan\n' })
  const subPath = join(dir, 'wt-subagent')
  git(root, 'worktree', 'add', '-q', '-b', 'agent-subagent', subPath, 'agent-main-agent')
  const tip = commit(subPath, 'the subagent’s part', { 'part.txt': 'part\n' })
  const own = { 'part.txt': { status: 'added', committed: true } }

  // In its checkout: without the commit on its record, the main agent's work reads as its own.
  const unknown = await readSessionChanges(root, await resolveSessionWork(inCheckout(subPath), 'session-sub'))
  assert.deepEqual(unknown.source === 'checkout' && Object.keys(unknown.changes).sort(), ['part.txt', 'plan.txt'])
  const live = await resolveSessionWork(inCheckout(subPath, { baseCommit: start }), 'session-sub')
  const liveRead = await readSessionChanges(root, live)
  assert.deepEqual(liveRead.source === 'checkout' && liveRead.changes, own)
  assert.equal(await readSessionFileDiff(root, live, 'plan.txt'), null, 'the main agent’s file is no change of this session')

  // On its branch, its checkout gone.
  git(root, 'worktree', 'remove', subPath)
  const onBranch = await resolve(deps({ status: 'done', computer: 'this-computer', branch: 'agent-subagent', baseCommit: start }))
  assert.deepEqual(onBranch, { source: 'branch', branch: 'agent-subagent', ref: tip, base: start, merged: false })
  const branchRead = await readSessionChanges(root, onBranch)
  assert.deepEqual(branchRead.source === 'branch' && branchRead.changes, own)
  // A commit this computer does not have is no base: the default branch is.
  const elsewhere = await readSessionChanges(root, await resolve(deps({ branch: 'agent-subagent', baseCommit: '0'.repeat(40) })))
  assert.deepEqual(elsewhere.source === 'branch' && Object.keys(elsewhere.changes).sort(), ['part.txt', 'plan.txt'])

  // Landed: merged into the main agent's branch, its own branch gone, its last commit kept and on its record.
  git(mainPath, 'merge', '-q', '--no-ff', '-m', 'Merge branch agent-subagent', 'agent-subagent')
  git(root, 'update-ref', 'refs/landed/session-sub', tip)
  git(root, 'branch', '-q', '-D', 'agent-subagent')
  const landed = await resolve(deps({ status: 'done', computer: 'this-computer', baseCommit: start, landed: tip }))
  assert.deepEqual(landed, { source: 'landed', ref: tip, base: start })
  const landedRead = await readSessionChanges(root, landed)
  assert.equal(landedRead.source, 'landed')
  if (landedRead.source !== 'landed') return
  assert.deepEqual(landedRead.changes, own)
  assert.match((await readSessionFileDiff(root, landed, 'part.txt'))?.patch ?? '', /\+part/)

  // The main agent's branch squashed and deleted later changes nothing: the kept ref holds the commit.
  git(root, 'worktree', 'remove', mainPath)
  git(root, 'branch', '-q', '-D', 'agent-main-agent')
  assert.deepEqual(await readSessionChanges(root, await resolve(deps({ status: 'done', computer: 'this-computer', baseCommit: start, landed: tip }))), landedRead)

  // A landed session whose commit this computer does not have is gone, never "changed nothing".
  assert.deepEqual(await resolve(deps({ status: 'done', computer: 'this-computer', landed: '0'.repeat(40) })), { source: 'gone' })
})

test('a session from the default branch whose record names its start: what it took in from the default branch is not marked, and its changes are still marked once the default branch has them', async () => {
  git(root, 'checkout', '-q', 'main')
  const start = git(root, 'rev-parse', 'main')
  const path = join(dir, 'wt-started')
  git(root, 'worktree', 'add', '-q', '-b', 'agent-started', path, 'main')
  commit(path, 'own work', { 'own.txt': 'own\n' })
  // The default branch moves on, and the session takes it in.
  commit(root, 'somebody else', { 'theirs.txt': 'theirs\n' })
  git(path, 'merge', '-q', '--no-ff', '-m', 'take main in', 'main')
  const own = { 'own.txt': { status: 'added', committed: true } }
  const live = await readSessionChanges(root, await resolveSessionWork(inCheckout(path, { baseCommit: start }), 'session-started'))
  assert.deepEqual(live.source === 'checkout' && live.changes, own)

  // Merged into the default branch, its branch still here: measured from its start.
  git(root, 'worktree', 'remove', path)
  git(root, 'merge', '-q', '--ff-only', 'agent-started')
  const merged = await readSessionChanges(root, await resolve(deps({ status: 'done', computer: 'this-computer', branch: 'agent-started', baseCommit: start })))
  assert.equal(merged.source, 'branch')
  assert.ok(merged.source === 'branch' && merged.changes['own.txt'], 'what it changed is still read')
  // With no start on its record, nothing is left to mark once it is merged.
  const unnamed = await readSessionChanges(root, await resolve(deps({ status: 'done', computer: 'this-computer', branch: 'agent-started' })))
  assert.deepEqual(unnamed.source === 'branch' && unnamed.changes, {})
  git(root, 'branch', '-q', '-D', 'agent-started')
})

test('whether a session’s work is merged: not while the default branch lacks it, once that branch has it, once its pull request merged at its last commit, and never with work left uncommitted', async () => {
  git(root, 'checkout', '-q', 'main')
  const start = git(root, 'rev-parse', 'main')
  const path = join(dir, 'wt-waiting')
  git(root, 'worktree', 'add', '-q', '-b', 'agent-waiting', path, 'main')
  const session: Said = { status: 'done', computer: 'this-computer', branch: 'agent-waiting', baseCommit: start }

  // Nothing changed yet: nothing is merged, whatever the default branch holds.
  const idle = await readSessionChanges(root, await resolveSessionWork(inCheckout(path, { baseCommit: start }), 'session-waiting'))
  assert.equal(idle.source === 'checkout' && idle.merged, false)

  const tip = commit(path, 'own work', { 'kept.txt': 'kept\n' }, ['c.txt'])
  const waiting = await readSessionChanges(root, await resolveSessionWork(inCheckout(path, { baseCommit: start }), 'session-waiting'))
  assert.equal(waiting.source === 'checkout' && waiting.merged, false, 'the default branch does not have it yet')

  // Squashed by its pull request, the branch still here: merged when the request merged this very commit.
  const squashed = { value: [{ number: 9, url: 'u', state: 'MERGED', title: '', mergeCommit: start, headRefOid: tip }] }
  const bySquash = await resolve(deps({ ...session, pr: { number: 9 } }, squashed))
  assert.deepEqual(bySquash, { source: 'branch', branch: 'agent-waiting', ref: tip, base: start, merged: true })
  const movedOn = { value: [{ number: 9, url: 'u', state: 'MERGED', title: '', mergeCommit: start, headRefOid: start }] }
  assert.equal((await resolve(deps({ ...session, pr: { number: 9 } }, movedOn)) as { merged?: boolean }).merged, false, 'a commit made after the merge is not merged')
  assert.equal((await resolve(deps({ ...session, pr: { number: 9 } }, { pending: true })) as { merged?: boolean }).merged, false, 'a lookup still out says nothing')

  // The default branch takes it in.
  git(root, 'merge', '-q', '--ff-only', 'agent-waiting')
  const inCheckoutRead = await readSessionChanges(root, await resolveSessionWork(inCheckout(path, { baseCommit: start }), 'session-waiting'))
  assert.deepEqual(inCheckoutRead.source === 'checkout' && [inCheckoutRead.merged, inCheckoutRead.changes], [true, { 'c.txt': { status: 'deleted', committed: true }, 'kept.txt': { status: 'added', committed: true } }])
  // More work on disk, not committed: that is not merged.
  await writeFile(join(path, 'more.txt'), 'more\n')
  const dirty = await readSessionChanges(root, await resolveSessionWork(inCheckout(path, { baseCommit: start }), 'session-waiting'))
  assert.equal(dirty.source === 'checkout' && dirty.merged, false)
  await unlink(join(path, 'more.txt'))

  git(root, 'worktree', 'remove', path)
  const onBranch = await readSessionChanges(root, await resolve(deps(session)))
  assert.deepEqual(onBranch, { source: 'branch', branch: 'agent-waiting', changes: { 'c.txt': { status: 'deleted', committed: true }, 'kept.txt': { status: 'added', committed: true } }, merged: true })
  assert.match((await readSessionFileDiff(root, await resolve(deps(session)), 'kept.txt'))?.patch ?? '', /\+kept/, 'its diff is still read')

  // Landed, its branch gone: merged by what it is.
  git(root, 'update-ref', 'refs/landed/session-waiting', tip)
  git(root, 'branch', '-q', '-D', 'agent-waiting')
  const landed = await readSessionChanges(root, await resolve(deps({ status: 'done', computer: 'this-computer', baseCommit: start, landed: tip })))
  assert.equal(landed.source === 'landed' && landed.merged, true)
})

test('a session’s commits are listed newest first, uncommitted work in none; one commit reads as what it alone changed; a commit that is not the session’s is not read', async () => {
  const path = join(dir, 'wt-commits')
  git(root, 'worktree', 'add', '-q', '-b', 'agent-commits', path, 'main')
  const base = git(root, 'rev-parse', 'main')
  const first = commit(path, 'Add b', { 'b.txt': 'b\n' })
  const second = commit(path, 'Change a, drop b', { 'a.txt': 'a3\n' }, ['b.txt'])
  await writeFile(join(path, 'e.txt'), 'not committed\n')

  const at = await resolveSessionWork(inCheckout(path), 'session-commits')
  const commits = await readSessionCommits(root, at)
  assert.deepEqual(commits.map(c => [c.sha, c.subject, c.author]), [[second, 'Change a, drop b', 't'], [first, 'Add b', 't']])
  assert.equal(commits[0]!.short, second.slice(0, commits[0]!.short.length))
  assert.ok(!Number.isNaN(Date.parse(commits[0]!.date)))

  // All changes: b.txt came and went, so it is not marked. One commit: only its own change.
  const read = await readSessionChanges(root, at)
  assert.deepEqual(Object.keys('changes' in read ? read.changes : {}).sort(), ['a.txt', 'e.txt'])
  assert.deepEqual(await readSessionCommitChanges(root, at, first), { 'b.txt': { status: 'added', committed: true } })
  assert.deepEqual(await readSessionCommitChanges(root, at, second), { 'a.txt': { status: 'modified', committed: true }, 'b.txt': { status: 'deleted', committed: true } })
  assert.match((await readSessionCommitFileDiff(root, at, first, 'b.txt'))?.patch ?? '', /\+b/)
  assert.match((await readSessionCommitFileDiff(root, at, second, 'a.txt'))?.patch ?? '', /\+a3/)
  assert.equal(await readSessionCommitFileDiff(root, at, first, 'a.txt'), null, 'a path the commit did not change')
  assert.equal(await readSessionCommitFileDiff(root, at, second, '../outside'), null)

  // The project's own commit is not one of the session's, and neither is a name that is no commit id.
  assert.equal(await readSessionCommitChanges(root, at, base), null)
  assert.equal(await readSessionCommitFileDiff(root, at, base, 'a.txt'), null)
  assert.equal(await readSessionCommitChanges(root, at, 'main'), null)

  // The same list once the checkout is gone, read from the branch; none for a session with nothing measured.
  const onBranch = await resolve(deps({ status: 'done', computer: 'this-computer', branch: 'agent-commits' }))
  assert.deepEqual((await readSessionCommits(root, onBranch)).map(c => c.sha), [second, first])
  assert.deepEqual(await readSessionCommitChanges(root, onBranch, first), { 'b.txt': { status: 'added', committed: true } })
  assert.deepEqual(await readSessionCommits(root, { source: 'gone' }), [])
  assert.deepEqual(await readSessionCommits(root, { source: 'unchanged' }), [])
})

test('each changed file carries its lines added and removed, committed or on disk', async () => {
  const path = join(dir, 'wt-counts')
  git(root, 'worktree', 'add', '-q', '-b', 'agent-counts', path, 'main')
  const base = git(root, 'rev-parse', 'main')
  commit(path, 'two lines', { 'counted.txt': 'one\ntwo\n' })
  await writeFile(join(path, 'loose.txt'), 'a\nb\nc\n')
  await writeFile(join(path, 'staged.txt'), 'x\ny\n')
  git(path, 'add', 'staged.txt')
  const read = await readChanges(root, await resolveSessionWork(inCheckout(path, { baseCommit: base }), 'session-counts'))
  assert.ok('changes' in read)
  assert.deepEqual(read.changes['counted.txt'], { status: 'added', committed: true, added: 2, removed: 0 })
  assert.deepEqual(read.changes['loose.txt'], { status: 'untracked', committed: false, added: 3, removed: 0 })
  // A new file staged and not committed is added, as git marks it, not modified.
  assert.deepEqual(read.changes['staged.txt'], { status: 'added', committed: false, added: 2, removed: 0 })
})

test("a session's copy of another repository is read in its own folder, measured from the commit it was made at; a name that is no folder's own, or a copy not there, is gone", async () => {
  const home = await mkdtemp(join(tmpdir(), 'copy-work-'))
  try {
    const copy = join(home, '2026-11-26T00-00-00-000Z', 'site')
    execFileSync('mkdir', ['-p', copy])
    git(copy, 'init', '-q', '-b', 'main')
    git(copy, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'start')
    const start = git(copy, 'rev-parse', 'HEAD')
    git(copy, 'config', 'openagent.start', start)
    git(copy, 'checkout', '-q', '-b', 'agent-x')
    await writeFile(join(copy, 'a.txt'), 'a\n')
    git(copy, 'add', '-A')
    git(copy, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'add a')
    const at = await resolveCopyWork('2026-11-26T00-00-00-000Z', 'site', undefined, home)
    assert.deepEqual(at, { source: 'checkout', path: copy, base: start, merged: false })
    const changes = await readChanges(home, at)
    assert.deepEqual('changes' in changes ? Object.keys(changes.changes) : [], ['a.txt'])
    // A copy made before copies named their start is measured from where it left its default branch.
    git(copy, 'config', '--unset', 'openagent.start')
    assert.deepEqual(await resolveCopyWork('2026-11-26T00-00-00-000Z', 'site', undefined, home), { source: 'checkout', path: copy, base: start, merged: false })
    for (const [sessionId, repo] of [['2026-11-26T00-00-00-000Z', '../site'], ['2026-11-26T00-00-00-000Z', '.git'], ['../x', 'site'], ['2026-11-26T00-00-00-000Z', 'gone']])
      assert.deepEqual(await resolveCopyWork(sessionId!, repo!, undefined, home), { source: 'gone' }, `${sessionId} ${repo}`)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
