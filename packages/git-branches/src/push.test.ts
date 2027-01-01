import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitTimeoutError, nodeGitRunner, type GitRunner } from '@openagt/git'
import { createCheckout } from './checkout.js'
import { FORK_NEEDS_WORKFLOW_SCOPE, pushBranch, pushBranchByName, pushCheckout, pushReason } from './push.js'
import { runCli } from './cli.js'

// Pushing is the agent's last git step (#1820): the branch reaches origin, on a clean tree only.
// What happens to the branch on the git host is another package's. Real git and a bare origin.

const git = nodeGitRunner()

async function repoWithOrigin(): Promise<string> {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'branches-push-')))
  const repo = join(base, 'repo')
  await mkdir(repo)
  await git(['init', '-q', '-b', 'main'], repo)
  await git(['config', 'user.email', 't@t'], repo)
  await git(['config', 'user.name', 't'], repo)
  await writeFile(join(repo, 'index.html'), '<h1>Hello</h1>\n')
  await git(['add', '-A'], repo)
  await git(['commit', '-q', '-m', 'init'], repo)
  await git(['init', '-q', '--bare', join(base, 'origin.git')], base)
  await git(['remote', 'add', 'origin', join(base, 'origin.git')], repo)
  await git(['push', '-q', '-u', 'origin', 'main'], repo)
  return repo
}

async function commitWork(path: string): Promise<void> {
  await writeFile(join(path, 'index.html'), '<h1>Welcome</h1>\n')
  await git(['config', 'user.email', 't@t'], path)
  await git(['config', 'user.name', 't'], path)
  await git(['add', '-A'], path)
  await git(['commit', '-q', '-m', 'work'], path)
}

const onOrigin = async (repo: string, branch: string): Promise<string> => (await git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], repo).catch(() => '')).trim()

test('push: a clean checkout\'s branch reaches origin; a dirty tree is refused before anything is pushed', async () => {
  const repo = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { sessionId: 'a1' })
    await writeFile(join(path, 'notes.txt'), 'uncommitted\n')
    assert.deepEqual(await pushCheckout(path), { ok: false, reason: 'dirty', branch: 'agent-a1' })
    assert.equal(await onOrigin(repo, 'agent-a1'), '', 'nothing was pushed')

    await rm(join(path, 'notes.txt'))
    await commitWork(path)
    assert.deepEqual(await pushCheckout(path), { ok: true, branch: 'agent-a1', pushed: true })
    assert.equal(await onOrigin(repo, 'agent-a1'), (await git(['rev-parse', 'HEAD'], path)).trim())
    // No upstream is written: that takes the shared `.git/config` lock a running agent's own git command may need.
    assert.equal(await git(['config', '--get', 'branch.agent-a1.remote'], repo).catch(() => ''), '', 'no upstream set')
    assert.deepEqual(await pushCheckout(join(path, '..')), { ok: false, reason: 'not-a-worktree' })
  } finally {
    await rm(join(repo, '..'), { recursive: true, force: true, maxRetries: 10 })
  }
})

test('push by name: the checkout on the branch is pushed under its clean rule; a local branch without one is pushed; one only origin has is left as it is; one nowhere is no-branch', async () => {
  const repo = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { sessionId: 'b1' })
    await commitWork(path)
    await writeFile(join(path, 'draft.txt'), 'uncommitted\n')
    assert.deepEqual(await pushBranchByName(repo, 'agent-b1'), { ok: false, reason: 'dirty', branch: 'agent-b1' })
    await rm(join(path, 'draft.txt'))
    assert.deepEqual(await pushBranchByName(repo, 'agent-b1'), { ok: true, branch: 'agent-b1', pushed: true })
    assert.equal(await onOrigin(repo, 'agent-b1'), (await git(['rev-parse', 'HEAD'], path)).trim())

    // A local branch with no checkout: the agent's checkout was reclaimed already.
    await git(['branch', 'agent-b2', 'main'], repo)
    await git(['switch', '-q', 'agent-b2'], repo)
    await commitWork(repo)
    await git(['switch', '-q', 'main'], repo)
    assert.deepEqual(await pushBranchByName(repo, 'agent-b2'), { ok: true, branch: 'agent-b2', pushed: true })
    assert.equal(await onOrigin(repo, 'agent-b2'), (await git(['rev-parse', 'agent-b2'], repo)).trim())

    // A branch only origin has: pushed from elsewhere, nothing here to push.
    await git(['branch', 'claude/remote-only', 'main'], repo)
    await git(['push', '-q', 'origin', 'claude/remote-only'], repo)
    await git(['branch', '-D', 'claude/remote-only'], repo)
    const remoteTip = await onOrigin(repo, 'claude/remote-only')
    assert.deepEqual(await pushBranchByName(repo, 'claude/remote-only'), { ok: true, branch: 'claude/remote-only', pushed: false })
    assert.equal(await onOrigin(repo, 'claude/remote-only'), remoteTip, 'untouched')
    assert.equal(await git(['rev-parse', '--verify', '--quiet', 'refs/heads/claude/remote-only'], repo).then(() => true, () => false), false, 'no local branch was made')

    assert.deepEqual(await pushBranchByName(repo, 'nowhere'), { ok: false, reason: 'no-branch', branch: 'nowhere' })
  } finally {
    await rm(join(repo, '..'), { recursive: true, force: true, maxRetries: 10 })
  }
})

test('the command line: a bare `push` acts on the checkout it runs in, `push --branch` on the project; a refusal is exit 1 with its line', async () => {
  const repo = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { sessionId: 'c1' })
    const io = () => {
      const out: string[] = []
      const err: string[] = []
      return { out, err, io: { stdout: (l: string) => out.push(l), stderr: (l: string) => err.push(l) } }
    }
    const dirty = io()
    await writeFile(join(path, 'wip.txt'), 'wip\n')
    assert.equal(await runCli(['push'], { cwd: join(path, 'src-or-anywhere-under').replace(/\/src-or-anywhere-under$/, ''), ...dirty.io }), 1)
    assert.deepEqual(JSON.parse(dirty.out[0]!), { ok: false, reason: 'dirty', branch: 'agent-c1' })
    assert.equal(dirty.err[0], 'agent-c1 has uncommitted work; commit or delete it, then push')

    await rm(join(path, 'wip.txt'))
    await commitWork(path)
    const ok = io()
    assert.equal(await runCli(['push'], { cwd: path, ...ok.io }), 0)
    assert.deepEqual(JSON.parse(ok.out[0]!), { ok: true, branch: 'agent-c1', pushed: true })

    const byName = io()
    assert.equal(await runCli(['push', '--branch', 'nowhere'], { cwd: repo, ...byName.io }), 1)
    assert.deepEqual(JSON.parse(byName.out[0]!), { ok: false, reason: 'no-branch', branch: 'nowhere' })
    assert.equal(byName.err[0], 'no branch nowhere, here or on origin')

    const usage = io()
    assert.equal(await runCli(['push', '--branch', ''], { cwd: repo, ...usage.io }), 2)
    assert.equal(usage.out.length, 0)
  } finally {
    await rm(join(repo, '..'), { recursive: true, force: true, maxRetries: 10 })
  }
})

test("an agent's push merges origin's latest default branch in first, so its pull request never goes out conflicting; one that conflicts is undone and pushes nothing (#2885)", async () => {
  const repo = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { sessionId: 'm1' })
    await commitWork(path)
    // Also for a person whose git merges only what is straight ahead.
    await git(['config', 'merge.ff', 'only'], repo)
    // Main moves while the agent works, in another file.
    const moveMain = async (file: string, text: string) => {
      await writeFile(join(repo, file), text)
      await git(['add', '-A'], repo)
      await git(['commit', '-q', '-m', `main: ${file}`], repo)
      await git(['push', '-q', 'origin', 'main'], repo)
      return (await git(['rev-parse', 'HEAD'], repo)).trim()
    }
    const moved = await moveMain('about.html', '<p>About</p>\n')
    const io = () => {
      const out: string[] = []
      const err: string[] = []
      return { out, err, io: { stdout: (l: string) => out.push(l), stderr: (l: string) => err.push(l) } }
    }
    const first = io()
    assert.equal(await runCli(['push'], { cwd: path, ...first.io }), 0)
    assert.deepEqual(JSON.parse(first.out[0]!), { ok: true, branch: 'agent-m1', pushed: true, merged: 'main' })
    const pushed = await onOrigin(repo, 'agent-m1')
    assert.equal(pushed, (await git(['rev-parse', 'HEAD'], path)).trim())
    await git(['merge-base', '--is-ancestor', moved, pushed], repo)
    assert.equal((await git(['log', '-1', '--format=%P', pushed], repo)).trim().split(' ').length, 2, 'a merge, never a rebase')

    // Nothing new on main: pushed as it is, nothing merged.
    assert.deepEqual(await pushCheckout(path, git, {}), { ok: true, branch: 'agent-m1', pushed: true })

    // Main changes the line the branch changed: the merge is undone, nothing is pushed, and the files are named.
    await moveMain('index.html', '<h1>Hi</h1>\n')
    await writeFile(join(path, 'more.txt'), 'more\n')
    await git(['add', '-A'], path)
    await git(['commit', '-q', '-m', 'more'], path)
    const head = (await git(['rev-parse', 'HEAD'], path)).trim()
    const conflict = io()
    assert.equal(await runCli(['push'], { cwd: path, ...conflict.io }), 1)
    assert.deepEqual(JSON.parse(conflict.out[0]!), { ok: false, reason: 'conflict', branch: 'agent-m1', base: 'main', files: ['index.html'] })
    assert.match(conflict.err[0]!, /^agent-m1 conflicts with the latest main, in index\.html; nothing was pushed\. Merge origin\/main into it yourself/)
    assert.equal(await onOrigin(repo, 'agent-m1'), pushed, 'nothing pushed')
    assert.equal((await git(['rev-parse', 'HEAD'], path)).trim(), head, 'the merge undone')
    assert.equal((await git(['status', '--porcelain'], path)).trim(), '', 'the checkout left clean')

    // --base names the branch its pull request goes into: that one's latest is merged in, not main's.
    await git(['push', '-q', 'origin', `${pushed}:refs/heads/release`], repo)
    assert.deepEqual(await pushCheckout(path, git, { base: 'release' }), { ok: true, branch: 'agent-m1', pushed: true })
    // A person's push by name merges nothing.
    assert.deepEqual(await pushBranchByName(repo, 'agent-m1'), { ok: true, branch: 'agent-m1', pushed: true })
  } finally {
    await rm(join(repo, '..'), { recursive: true, force: true, maxRetries: 10 })
  }
})

test("a refused push names the fork its checkout's own config says is behind the project for want of the workflow scope; another checkout's push names none", async () => {
  const repo = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { sessionId: 'f1' })
    const other = (await createCheckout(repo, { sessionId: 'f2' })).path
    await commitWork(path)
    await commitWork(other)
    await git(['config', 'extensions.worktreeConfig', 'true'], path)
    await git(['config', '--worktree', FORK_NEEDS_WORKFLOW_SCOPE, 'brillout-agent/vike'], path)
    // GitHub refuses it: here, an origin that declines every push.
    const hook = join(repo, '..', 'origin.git', 'hooks', 'pre-receive')
    await writeFile(hook, '#!/bin/sh\necho declined >&2\nexit 1\n', { mode: 0o755 })
    const refused = await pushCheckout(path)
    assert.equal(refused.ok, false)
    assert.equal(!refused.ok && refused.reason === 'push-failed' ? refused.forkBehind : undefined, 'brillout-agent/vike')
    const plain = await pushCheckout(other)
    assert.equal(!plain.ok && plain.reason === 'push-failed' && 'forkBehind' in plain, false)
  } finally {
    await rm(join(repo, '..'), { recursive: true, force: true, maxRetries: 10 })
  }
})

test("a checkout's push goes where its own config sends it, not where the project's folder's does: a session's fork", async () => {
  const repo = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { sessionId: 'p1' })
    await commitWork(path)
    const fork = join(repo, '..', 'fork.git')
    await git(['init', '-q', '--bare', fork], repo)
    await git(['config', 'extensions.worktreeConfig', 'true'], path)
    await git(['config', '--worktree', 'remote.origin.pushurl', fork], path)
    assert.deepEqual(await pushCheckout(path), { ok: true, branch: 'agent-p1', pushed: true })
    assert.equal((await git(['rev-parse', 'refs/heads/agent-p1'], fork)).trim(), (await git(['rev-parse', 'HEAD'], path)).trim())
    assert.equal(await git(['rev-parse', '--verify', '--quiet', 'refs/heads/agent-p1'], join(repo, '..', 'origin.git')).catch(() => ''), '', 'not pushed to origin')
  } finally {
    await rm(join(repo, '..'), { recursive: true, force: true, maxRetries: 10 })
  }
})

test('a failed push comes back as an error rather than throwing', async () => {
  const git: GitRunner = async () => {
    throw new Error('no remote configured')
  }
  const result = await pushBranch('/repo', 'b', git)
  assert.deepEqual(result, { ok: false, error: 'no remote configured' })
})

test('a timed-out push says so instead of reading like a rejected push (#997)', async () => {
  const git: GitRunner = async args => {
    throw new GitTimeoutError(args, 120_000)
  }
  const result = await pushBranch('/repo', 'b', git)
  assert.equal(result.ok, false)
  const error = result.ok === false ? result.error : ''
  // A SIGTERM'd push has empty stderr, so this used to surface as a bare 'Command failed: git push'.
  assert.match(error, /timed out after 120000ms/)
  assert.match(error, /push origin b/)
})

test("a push the host's rules declined says which rule, in the host's own words", async () => {
  const repo = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { sessionId: 'd1' })
    await commitWork(path)
    const hook = join(repo, '..', 'origin.git', 'hooks', 'pre-receive')
    await writeFile(hook, '#!/bin/sh\necho "error: GH001: Large files detected." >&2\necho >&2\necho "  ————————" >&2\necho "error: File big.bin is 150.00 MB; this exceeds the limit of 100.00 MB" >&2\nexit 1\n', { mode: 0o755 })
    const declined = await pushCheckout(path)
    assert.equal(!declined.ok && declined.reason === 'push-failed' ? declined.detail : undefined, 'pre-receive hook declined: GH001: Large files detected. · File big.bin is 150.00 MB; this exceeds the limit of 100.00 MB')
  } finally {
    await rm(join(repo, '..'), { recursive: true, force: true, maxRetries: 10 })
  }
})

test("a push the repository's own pre-push hook stopped says so, with the last it printed", async () => {
  const repo = await repoWithOrigin()
  try {
    const { path } = await createCheckout(repo, { sessionId: 'h1' })
    await commitWork(path)
    const hook = join(repo, '.git', 'hooks', 'pre-push')
    await writeFile(hook, '#!/bin/sh\necho checking\necho "src/a.ts: 3 problems"\necho "Fix them, then push."\necho "husky - pre-push script failed (code 1)" >&2\nexit 1\n', { mode: 0o755 })
    const stopped = await pushCheckout(path)
    assert.equal(!stopped.ok && stopped.reason === 'push-failed' ? stopped.detail : undefined, "The repository's pre-push hook stopped it: src/a.ts: 3 problems · Fix them, then push. · husky - pre-push script failed (code 1)")
    await writeFile(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const silent = await pushCheckout(path)
    assert.equal(!silent.ok && silent.reason === 'push-failed' ? silent.detail : undefined, "The repository's pre-push hook stopped it")
    // An error of git's own is no hook's.
    assert.equal(pushReason(new Error("Command failed: git push origin x\nerror: src refspec x does not match any\nerror: failed to push some refs to 'o'")), 'error: src refspec x does not match any')
  } finally {
    await rm(join(repo, '..'), { recursive: true, force: true })
  }
})

test("a refused push says why, from git's rejected line, not its last one; GitHub's workflow refusal in plain words, with what to do", async () => {
  // What git wrote when GitHub refused a branch that changes a workflow (2026-12-02).
  const workflow = [
    'Command failed: git push origin agent-ticket-types-checkout',
    'To https://github.com/suleimansh/ticket-platform.git',
    ' ! [remote rejected] agent-ticket-types-checkout -> agent-ticket-types-checkout (refusing to allow an OAuth App to create or update workflow `.github/workflows/ci.yml` without `workflow` scope)',
    "error: failed to push some refs to 'https://github.com/suleimansh/ticket-platform.git'",
  ].join('\n')
  const git: GitRunner = async () => {
    throw new Error(workflow)
  }
  const pushed = await pushBranch('/repo', 'agent-ticket-types-checkout', git)
  assert.equal(pushed.ok, false)
  const said = pushed.ok === false ? pushed.error : ''
  assert.doesNotMatch(said, /failed to push some refs/)
  assert.match(said, /^GitHub refused it: the branch changes the workflow file \.github\/workflows\/ci\.yml/)
  assert.match(said, /Settings › Accounts shows how to add it/)
  // Someone else pushed to the branch: what to do is said.
  assert.equal(pushReason(new Error(' ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to \'x\'')), "origin's branch has commits this one lacks: fetch and merge them, then push again (fetch first)")
  // A host that says why on its own lines.
  assert.equal(pushReason(new Error('remote: \nremote: error: GH006: Protected branch update failed for refs/heads/main.\nerror: failed to push some refs to \'x\'')), 'error: GH006: Protected branch update failed for refs/heads/main.')
  assert.equal(pushReason(new Error('fatal: could not read Username')), 'fatal: could not read Username')
})
