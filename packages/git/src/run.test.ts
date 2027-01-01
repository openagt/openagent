import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { GIT_PUSH_TIMEOUT_MS, GIT_READ_TIMEOUT_MS, GIT_WRITE_TIMEOUT_MS, GIT_SLOW_TIMEOUT_MS, gitTimeoutMs, gitReason, nodeGitRunner, GitTimeoutError, isGitTimeout } from './run.js'

/**
 * Git invocations a caller may run through the runner — the package's own and a caller's (#997) —
 * against the budget each should get. The point of the split is that these are not all the same number.
 */
const BUDGETS: { args: string[]; ms: number }[] = [
  // The network and a whole checkout: the two the flat 10s budget was killing. A push runs the repository's tests first, where its hook does.
  { args: ['push', 'origin', 'agent-1'], ms: GIT_PUSH_TIMEOUT_MS },
  { args: ['worktree', 'add', '-b', 'agent-1', '/wt', 'main'], ms: GIT_SLOW_TIMEOUT_MS },
  { args: ['worktree', 'add', '/wt', 'agent-1'], ms: GIT_SLOW_TIMEOUT_MS },
  { args: ['clone', 'https://example.com/repo.git', '/dest'], ms: GIT_SLOW_TIMEOUT_MS },
  { args: ['fetch', 'origin'], ms: GIT_SLOW_TIMEOUT_MS },
  // The hook a repository runs after a merge may install its packages.
  { args: ['merge', '--ff-only', 'agent-1'], ms: GIT_SLOW_TIMEOUT_MS },
  // Local mutations.
  { args: ['add', '-A'], ms: GIT_WRITE_TIMEOUT_MS },
  { args: ['commit', '-m', 'msg', '--', 'path'], ms: GIT_WRITE_TIMEOUT_MS },
  { args: ['init'], ms: GIT_WRITE_TIMEOUT_MS },
  { args: ['checkout', 'branch', '--', 'TODO.md'], ms: GIT_WRITE_TIMEOUT_MS },
  { args: ['worktree', 'remove', '--force', '/wt'], ms: GIT_SLOW_TIMEOUT_MS },
  { args: ['worktree', 'prune'], ms: GIT_WRITE_TIMEOUT_MS },
  // Reads, which must stay short so a hung one does not hold the daemon for minutes.
  { args: ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['status', '--porcelain'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['rev-parse', '--abbrev-ref', 'HEAD'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['rev-parse', '--git-common-dir'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['rev-list', '--count', 'a..b'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['log', '--format=%H%x1f%s', 'a..b'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['diff', '--numstat', 'HEAD'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['show', 'HEAD:TODO.md'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['remote', 'get-url', 'origin'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['branch', '--list', '--merged', 'main', 'topic'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['branch', '--remotes', '--contains', 'refs/heads/agent-x', '--format=%(refname:short)'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['branch'], ms: GIT_READ_TIMEOUT_MS },
  // A global option ahead of the subcommand is not one of its flags (#1757): the listing still reads.
  { args: ['-C', '/repo', 'branch', '--list'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['-c', 'core.quotepath=off', 'branch'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['-C', '/repo', 'branch', '-D', 'agent-1'], ms: GIT_WRITE_TIMEOUT_MS },
  { args: ['branch', '-D', 'agent-1'], ms: GIT_WRITE_TIMEOUT_MS },
  { args: ['branch', '-m', 'agent-1', 'agent-cool'], ms: GIT_WRITE_TIMEOUT_MS },
  { args: ['branch', 'topic', 'abc123'], ms: GIT_WRITE_TIMEOUT_MS },
  { args: ['show-ref', '--verify', '--quiet', 'refs/heads/agent-x'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['for-each-ref', '--format=%(refname)', 'refs/heads/', 'refs/remotes/'], ms: GIT_READ_TIMEOUT_MS },
  { args: ['worktree', 'list', '--porcelain'], ms: GIT_READ_TIMEOUT_MS },
]

for (const { args, ms } of BUDGETS) {
  test(`gitTimeoutMs: \`git ${args.join(' ')}\` gets ${ms}ms (#997)`, () => {
    assert.equal(gitTimeoutMs(args), ms)
  })
}

test("a status read writes no index: it takes no lock a git add of the agent's or the person's could find there", async () => {
  const repo = await mkdtemp(join(tmpdir(), 'git-no-locks-'))
  try {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo })
    git('init', '-q')
    await writeFile(join(repo, 'a.txt'), 'a\n')
    git('add', '-A')
    git('commit', '-qm', 'a')
    // The file's times changed, its words did not: a plain `git status` refreshes the index and writes it back.
    await utimes(join(repo, 'a.txt'), new Date('2020-01-01'), new Date('2020-01-01'))
    const before = await readFile(join(repo, '.git', 'index'))
    assert.equal(await nodeGitRunner()(['status', '--porcelain'], repo), '')
    assert.deepEqual(await readFile(join(repo, '.git', 'index')), before)
    git('status', '--porcelain')
    assert.notDeepEqual(await readFile(join(repo, '.git', 'index')), before, 'a plain git status does write it: the test sees the difference')
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("a checkout whose only work is a new file is not clean, and its name is read as it is, whatever the person's git is set to", async () => {
  const repo = await mkdtemp(join(tmpdir(), 'git-settings-'))
  try {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo })
    git('init', '-q')
    git('config', 'status.showUntrackedFiles', 'no')
    await writeFile(join(repo, 'café.txt'), 'new\n')
    assert.equal(String(git('status', '--porcelain')), '', 'the setting hides it from a plain git status: the test sees the difference')
    assert.equal(await nodeGitRunner()(['status', '--porcelain'], repo), '?? café.txt\n')
    assert.equal(await nodeGitRunner()(['status', '--porcelain', '--untracked-files=no'], repo), '', 'a call that asks for none gets none')
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("a clone has an `origin`, and a branch says where it is pushed, whatever the person's git is set to", async () => {
  const home = await mkdtemp(join(tmpdir(), 'git-settings-'))
  try {
    await writeFile(join(home, 'settings'), '[user]\n\tname = t\n\temail = t@example.com\n[clone]\n\tdefaultRemoteName = upstream\n[push]\n\tdefault = nothing\n')
    const env = { GIT_CONFIG_GLOBAL: join(home, 'settings') }
    const plain = (cwd: string, ...args: string[]) => String(execFileSync('git', args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'ignore'] }))
    const git = nodeGitRunner(env)
    plain(home, 'init', '-q', '--bare', '-b', 'main', 'shop.git')
    await git(['clone', '--quiet', '--', join(home, 'shop.git'), join(home, 'shop')], home)
    const shop = join(home, 'shop')
    assert.equal(await git(['remote'], shop), 'origin\n')
    plain(shop, 'commit', '-q', '--allow-empty', '-m', 'first')
    plain(shop, 'push', '-q', '-u', 'origin', 'HEAD:main')
    const where = ['for-each-ref', '--format=%(push)', 'refs/heads/main']
    assert.equal(plain(shop, ...where), '\n', 'a plain git does not say: the test sees the difference')
    assert.equal(await git(where, shop), 'refs/remotes/origin/main\n')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('the git budgets stay split rather than collapsing to one number (#997)', () => {
  // Pinned on purpose: widening reads to "fix" a slow op would let a hung read hold the daemon.
  assert.equal(GIT_READ_TIMEOUT_MS, 10_000)
  assert.equal(GIT_WRITE_TIMEOUT_MS, 30_000)
  assert.equal(GIT_SLOW_TIMEOUT_MS, 120_000)
  assert.equal(GIT_PUSH_TIMEOUT_MS, 600_000)
})

test('gitTimeoutMs: a slow op gets far longer than a read (#997)', () => {
  assert.ok(
    gitTimeoutMs(['push', 'origin', 'b']) > gitTimeoutMs(['rev-parse', 'HEAD']) * 2,
    'push must not run under a read budget',
  )
  assert.ok(
    gitTimeoutMs(['worktree', 'add', '-b', 'b', '/wt']) > gitTimeoutMs(['worktree', 'list']) * 2,
    'worktree add must not run under the budget its read sibling gets',
  )
})

test('gitTimeoutMs: an unknown subcommand is treated as a mutation, not as slow (#997)', () => {
  assert.equal(gitTimeoutMs(['bisect', 'start']), GIT_WRITE_TIMEOUT_MS)
  assert.equal(gitTimeoutMs([]), GIT_WRITE_TIMEOUT_MS)
})

test('gitTimeoutMs: leading flags do not hide the subcommand (#997)', () => {
  assert.equal(gitTimeoutMs(['--no-pager', 'status', '--porcelain']), GIT_READ_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['--no-pager', 'push', 'origin', 'b']), GIT_PUSH_TIMEOUT_MS)
})

test('gitTimeoutMs: the value of a global option is not mistaken for the subcommand', () => {
  assert.equal(gitTimeoutMs(['-C', '/repo', 'push', 'origin', 'b']), GIT_PUSH_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['-C', '/repo', 'status', '--porcelain']), GIT_READ_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['-C', '/repo', 'commit', '-m', 'msg']), GIT_WRITE_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['-c', 'user.name=x', 'fetch', 'origin']), GIT_SLOW_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['--git-dir', '/repo/.git', 'clone', 'url', '/dest']), GIT_SLOW_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['--work-tree', '/repo', 'pull']), GIT_SLOW_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['--namespace', 'ns', 'log']), GIT_READ_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['--exec-path', '/libexec', 'push']), GIT_PUSH_TIMEOUT_MS)
})

test('gitTimeoutMs: a global option before `worktree` does not hide `add`', () => {
  assert.equal(gitTimeoutMs(['-C', '/repo', 'worktree', 'add', '-b', 'b', '/wt']), GIT_SLOW_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['-C', '/repo', 'worktree', 'list', '--porcelain']), GIT_READ_TIMEOUT_MS)
})

test('gitTimeoutMs: an inline `--opt=value` global option carries its own value', () => {
  assert.equal(gitTimeoutMs(['--git-dir=/repo/.git', 'push', 'origin', 'b']), GIT_PUSH_TIMEOUT_MS)
  assert.equal(gitTimeoutMs(['--git-dir=/repo/.git', 'status']), GIT_READ_TIMEOUT_MS)
})

test('a timeout is distinguishable from a git rejection (#997)', () => {
  assert.equal(isGitTimeout(new GitTimeoutError(['push'], 120_000)), true)
  assert.equal(isGitTimeout(new Error("fatal: 'origin' does not appear to be a git repository")), false)
})

test("a push failure shows git's reason, not the command echoed back", () => {
  // execFile buries the useful line under its own 'Command failed:' preamble.
  const err = new Error("Command failed: git push origin b\nfatal: 'origin' does not appear to be a git repository\n")
  assert.equal(gitReason(err), "fatal: 'origin' does not appear to be a git repository")
  assert.equal(gitReason(new Error('something odd')), 'something odd')
  assert.equal(gitReason(new Error('Command failed: git push origin b\n')), 'Command failed: git push origin b', 'when git printed nothing')
  // A hook stopped it, and says why in words of its own, last.
  const hook = "Command failed: git merge x\n⧗ input: Merge main\n✖ type may not be empty [type-empty]\n✖ found 1 problem, 0 warnings\nhusky - commit-msg script failed (code 1)\nNot committing merge; use 'git commit' to complete the merge.\n"
  assert.equal(gitReason(new Error(hook)), '✖ type may not be empty [type-empty] · ✖ found 1 problem, 0 warnings · husky - commit-msg script failed (code 1)')
})

test('a refusal that names files under it is said with them, the first five', () => {
  const refused = (files: string[]) => gitReason(new Error(`Command failed: git merge x\nerror: Your local changes to the following files would be overwritten by merge:\n${files.map(file => `\t${file}\n`).join('')}Please commit your changes or stash them before you merge.\nAborting\n`))
  assert.equal(refused(['a.txt', 'b c.txt']), 'error: Your local changes to the following files would be overwritten by merge: a.txt, b c.txt')
  assert.equal(refused(['1', '2', '3', '4', '5', '6', '7']), 'error: Your local changes to the following files would be overwritten by merge: 1, 2, 3, 4, 5 and 2 more')
})

test("git says its words in English, whatever the computer's language: they are read for why it refused", async () => {
  const before = process.env['LANGUAGE']
  process.env['LANGUAGE'] = 'de'
  try {
    assert.equal(await nodeGitRunner()(['-c', 'alias.language=!echo "$LANGUAGE"', 'language'], tmpdir()), 'C\n')
  } finally {
    if (before === undefined) delete process.env['LANGUAGE']
    else process.env['LANGUAGE'] = before
  }
})

test('a file in a commit is read as its bytes, not as text', async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { gitBlob } = await import('./run.js')
  const dir = await mkdtemp(join(tmpdir(), 'git-blob-'))
  try {
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x80])
    await writeFile(join(dir, 'a.png'), bytes)
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir })
    git('init', '-q')
    git('add', 'a.png')
    git('commit', '-qm', 'a')
    assert.deepEqual(await gitBlob('HEAD:a.png', dir), bytes)
    await assert.rejects(gitBlob('HEAD:b.png', dir))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
