import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner } from '@openagt/git-branches'
import type { GitRunner } from '@openagt/hooks'
import type { GhRunner } from './gh.js'
import { FORK_KEPT_MS, keptForksIn, needsWorkflowScope, pushTarget } from './fork.js'

// An account that cannot write to the project (brillout-agent on vikejs/vike) pushes to its fork, made ready first.

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' })

/** gh as GitHub answers it for an account that may write to the project or not, and what it was asked; `merge` refuses bringing the fork up, with gh's line. */
function github(canPush: boolean, merge?: string) {
  const asked: string[] = []
  const gh: GhRunner = async args => {
    asked.push(args.slice(0, 3).join(' '))
    if (args[1] === 'repos/vikejs/vike') return `${canPush}\tmain\n`
    // The account's own fork it may write to; another account's it may not.
    if (args[1] === 'repos/brillout-agent/vike') return 'true\tvikejs/vike\n'
    if (args[1] === 'repos/someone-agent/vike') return 'false\tvikejs/vike\n'
    if (args.includes('repos/vikejs/vike/forks')) return 'brillout-agent/vike\n'
    if (merge !== undefined && args.includes('repos/brillout-agent/vike/merge-upstream')) throw new Error(merge)
    return ''
  }
  return { gh, asked }
}

/** A project's folder on vikejs/vike with a session's checkout in it, in a folder of its own. */
function project(root: string): { folder: string; checkout: string } {
  const folder = join(root, 'vike')
  git(root, 'init', '-q', '-b', 'main', folder)
  git(folder, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(folder, 'remote', 'add', 'origin', 'https://github.com/vikejs/vike.git')
  const checkout = join(folder, '.branches', 'agent-x')
  git(folder, 'worktree', 'add', '-q', '-b', 'agent-x', checkout)
  return { folder, checkout }
}

const behindMark = (cwd: string): string => {
  try {
    return git(cwd, 'config', '--get', 'openagent.forkNeedsWorkflowScope').trim()
  } catch {
    return ''
  }
}

test("a session checkout whose account cannot write to the project pushes to the account's fork, made and brought up to the project's main branch; the project's folder pushes as it did", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-fork-')))
  try {
    const folder = join(root, 'vike')
    git(root, 'init', '-q', '-b', 'main', folder)
    git(folder, 'commit', '-q', '--allow-empty', '-m', 'first')
    git(folder, 'remote', 'add', 'origin', 'https://github.com/vikejs/vike.git')
    const checkout = join(folder, '.branches', 'agent-x')
    git(folder, 'worktree', 'add', '-q', '-b', 'agent-x', checkout)

    const allowed = github(true)
    assert.deepEqual(await pushTarget(checkout, { gh: allowed.gh, point: true }), { ok: true })
    assert.deepEqual(allowed.asked, ['api repos/vikejs/vike --jq'], 'an account that may write makes no fork')

    const refused = github(false)
    assert.deepEqual(await pushTarget(checkout, { gh: refused.gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(refused.asked, ['api repos/vikejs/vike --jq', 'api -X POST', 'api -X POST'])
    assert.equal(git(checkout, 'remote', 'get-url', '--push', 'origin').trim(), 'https://github.com/brillout-agent/vike.git')
    assert.equal(git(folder, 'remote', 'get-url', '--push', 'origin').trim(), 'https://github.com/vikejs/vike.git', "the person's own pushes are not moved")
    // Pointed there already: the account may write to it, so it is kept, and brought up to the project again.
    const again = github(false)
    assert.deepEqual(await pushTarget(checkout, { gh: again.gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(again.asked, ['api repos/vikejs/vike --jq', 'api repos/brillout-agent/vike --jq', 'api -X POST'])
    // The project's folder itself is never pointed at the fork: the fork is answered, the push address stays.
    assert.deepEqual(await pushTarget(folder, { gh: github(false).gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.equal(git(folder, 'remote', 'get-url', '--push', 'origin').trim(), 'https://github.com/vikejs/vike.git')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a session's copy of the project in its session's folder (`branches add`) pushes to the account's fork, as its checkout does; the project's folder it was copied from pushes as it did (#2505)", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-fork-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = root
  try {
    const { folder } = project(root)
    // A clone in the session's folder, under the sessions home: its config is the session's alone.
    const copy = join(root, 'openagent-sessions', 's1', 'vike')
    execFileSync('git', ['clone', '-q', folder, copy])
    git(copy, 'remote', 'set-url', 'origin', 'https://github.com/vikejs/vike.git')
    assert.deepEqual(await pushTarget(copy, { gh: github(false).gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.equal(git(copy, 'remote', 'get-url', '--push', 'origin').trim(), 'https://github.com/brillout-agent/vike.git')
    assert.equal(git(copy, 'remote', 'get-url', 'origin').trim(), 'https://github.com/vikejs/vike.git', 'it still fetches from the project')
    assert.equal(git(folder, 'remote', 'get-url', '--push', 'origin').trim(), 'https://github.com/vikejs/vike.git')
    // A clone anywhere else is no session's: answered, not pointed.
    const elsewhere = join(root, 'elsewhere')
    execFileSync('git', ['clone', '-q', folder, elsewhere])
    git(elsewhere, 'remote', 'set-url', 'origin', 'https://github.com/vikejs/vike.git')
    assert.deepEqual(await pushTarget(elsewhere, { gh: github(false).gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.equal(git(elsewhere, 'remote', 'get-url', '--push', 'origin').trim(), 'https://github.com/vikejs/vike.git')
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(root, { recursive: true, force: true })
  }
})

test("a fork GitHub would not bring up to the project for want of the workflow scope is still pushed to, the reason kept: answered, and left in the session checkout's own config for its push's refusal; brought up later, it goes", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-fork-')))
  try {
    const { folder, checkout } = project(root)
    const refusal = 'gh: Upstream commits contain workflow changes, which require the `workflow` scope or `workflows` permission to merge. To merge these changes, please sync your fork from github.com (HTTP 422)'
    assert.deepEqual(await pushTarget(checkout, { gh: github(false, refusal).gh, point: true }), { ok: true, fork: 'brillout-agent/vike', behind: refusal })
    assert.ok(needsWorkflowScope(refusal))
    assert.equal(behindMark(checkout), 'brillout-agent/vike')
    assert.equal(behindMark(folder), '', "the project's folder is not marked")
    // Another reason is answered, and marks nothing.
    const conflict = 'gh: There are merge conflicts (HTTP 409)'
    assert.deepEqual(await pushTarget(checkout, { gh: github(false, conflict).gh, point: true }), { ok: true, fork: 'brillout-agent/vike', behind: conflict })
    assert.ok(!needsWorkflowScope(conflict))
    assert.equal(behindMark(checkout), '')
    // Marked again, then brought up: the mark goes.
    await pushTarget(checkout, { gh: github(false, refusal).gh, point: true })
    assert.deepEqual(await pushTarget(checkout, { gh: github(false).gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.equal(behindMark(checkout), '')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a push address another account's agent set in the project's shared config is not trusted: the session checkout pushes to its own account's fork, or to the project it may write to, by its own config; the shared value stays", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-fork-')))
  try {
    const { folder, checkout } = project(root)
    git(folder, 'config', 'remote.origin.pushurl', 'https://github.com/someone-agent/vike.git')
    const pushesOf = (cwd: string) => git(cwd, 'remote', 'get-url', '--push', '--all', 'origin').trim().split('\n')

    const refused = github(false)
    assert.deepEqual(await pushTarget(checkout, { gh: refused.gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(refused.asked, ['api repos/vikejs/vike --jq', 'api repos/someone-agent/vike --jq', 'api -X POST', 'api -X POST'])
    assert.deepEqual(pushesOf(checkout), ['https://github.com/brillout-agent/vike.git'], 'the shared address is set aside: git pushes to every one it reads')
    assert.deepEqual(pushesOf(folder), ['https://github.com/someone-agent/vike.git'], 'the shared config is not written')

    // An account that may write to the project pushes there, the other account's fork set aside.
    const other = join(folder, '.branches', 'agent-y')
    git(folder, 'worktree', 'add', '-q', '-b', 'agent-y', other)
    assert.deepEqual(await pushTarget(other, { gh: github(true).gh, point: true }), { ok: true })
    assert.deepEqual(pushesOf(other), ['https://github.com/vikejs/vike.git'])

    // The account's own fork in the shared config is kept, nothing written for it.
    git(folder, 'config', 'remote.origin.pushurl', 'https://github.com/brillout-agent/vike.git')
    const third = join(folder, '.branches', 'agent-z')
    git(folder, 'worktree', 'add', '-q', '-b', 'agent-z', third)
    assert.deepEqual(await pushTarget(third, { gh: github(false).gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.throws(() => git(third, 'config', '--worktree', '--get-all', 'remote.origin.pushurl'), 'none of its own')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('on a git older than 2.46, for which an empty push address clears nothing, a session checkout still pushes to one address alone: its fork, then the project once it may write there; it reads the project as before', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-fork-')))
  try {
    const { folder, checkout } = project(root)
    const shared = 'https://github.com/someone-agent/vike.git'
    git(folder, 'config', 'remote.origin.pushurl', shared)
    const pushesOf = (cwd: string) => git(cwd, 'remote', 'get-url', '--push', '--all', 'origin').trim().split('\n')
    // Such a git reads the shared address, the empty one and the checkout's own, whichever git runs this test. One of its own for each turn, as sessions have: what a runner read is kept.
    const real = nodeGitRunner()
    const oldGit = (): GitRunner => async (args, cwd) => (args.join(' ') === 'remote get-url --push --all origin' ? `${shared}\n\nhttps://github.com/own/vike.git\n` : real(args, cwd))

    // Twice, as a later turn does: nothing piles up.
    for (const _turn of [1, 2]) {
      assert.deepEqual(await pushTarget(checkout, { gh: github(false).gh, git: oldGit(), point: true }), { ok: true, fork: 'brillout-agent/vike' })
      assert.deepEqual(pushesOf(checkout), ['https://github.com/brillout-agent/vike.git'])
    }
    assert.equal(git(checkout, 'remote', 'get-url', 'origin').trim(), 'https://github.com/vikejs/vike.git')
    assert.deepEqual(pushesOf(folder), [shared], 'the shared config is not written')

    assert.deepEqual(await pushTarget(checkout, { gh: github(true).gh, git: oldGit(), point: true }), { ok: true })
    assert.deepEqual(pushesOf(checkout), ['https://github.com/vikejs/vike.git'])

    // The project's own address as the shared one cannot be rewritten without reading from the fork too: said, not done.
    git(folder, 'config', 'remote.origin.pushurl', 'https://github.com/vikejs/vike.git')
    const other = join(folder, '.branches', 'agent-y')
    git(folder, 'worktree', 'add', '-q', '-b', 'agent-y', other)
    const said = await pushTarget(other, { gh: github(false).gh, git: oldGit(), point: true })
    assert.match(said.ok ? '' : said.error, /its fork could not be made ready: the project's git config sets https:\/\/github\.com\/vikejs\/vike\.git as origin's push address, .*: update git, or run `git config --unset-all remote\.origin\.pushurl` in the project's folder$/)
    assert.equal(git(other, 'remote', 'get-url', 'origin').trim(), 'https://github.com/vikejs/vike.git')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('what could not be done is said as it is: a GitHub not reached says nothing of what the account may write, only a fork that cannot be made says it cannot write', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-fork-')))
  try {
    const { checkout } = project(root)
    const timeout = 'Get "https://api.github.com/repos/vikejs/vike": dial tcp 140.82.121.5:443: i/o timeout'
    const unreached: GhRunner = async () => {
      throw new Error(timeout)
    }
    assert.deepEqual(await pushTarget(checkout, { gh: unreached, point: true }), { ok: false, error: `whether your GitHub account can write to vikejs/vike could not be read from GitHub: ${timeout}` })

    const noFork: GhRunner = async args => {
      if (args[1] === 'repos/vikejs/vike') return 'false\tmain\n'
      throw new Error('HTTP 403: Resource not accessible by integration')
    }
    assert.deepEqual(await pushTarget(checkout, { gh: noFork, point: true }), { ok: false, error: 'your GitHub account cannot write to vikejs/vike, and its fork could not be made ready: HTTP 403: Resource not accessible by integration' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("an account's fork, once GitHub named it, is kept for its next sessions: they ask GitHub only whether the account may write to the project and to bring the fork up, and all of it again once that fails or a day went by", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-fork-')))
  try {
    const { folder, checkout } = project(root)
    let at = Date.parse('2026-12-08T10:00:00Z')
    const kept = keptForksIn(join(root, 'account'), () => at)
    // The first session asks whether the account may write, makes its fork and brings it up.
    const first = github(false)
    assert.deepEqual(await pushTarget(checkout, { gh: first.gh, point: true, kept }), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(first.asked, ['api repos/vikejs/vike --jq', 'api -X POST', 'api -X POST'])
    assert.equal(kept.of('vikejs/Vike'), 'brillout-agent/vike')
    // The next one, in a checkout of its own, asks whether the account may write, brings the fork up, and pushes there.
    const next = join(folder, '.branches', 'agent-y')
    git(folder, 'worktree', 'add', '-q', '-b', 'agent-y', next)
    const second = github(false)
    assert.deepEqual(await pushTarget(next, { gh: second.gh, point: true, kept }), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(second.asked, ['api repos/vikejs/vike --jq', 'api -X POST'])
    assert.equal(git(next, 'remote', 'get-url', '--push', 'origin').trim(), 'https://github.com/brillout-agent/vike.git')
    // So does a later turn of the first, whose checkout pushes there already.
    const turn = github(false)
    assert.deepEqual(await pushTarget(checkout, { gh: turn.gh, point: true, kept }), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(turn.asked, ['api repos/vikejs/vike --jq', 'api -X POST'])
    // A fork GitHub does not bring up (it is gone, or behind for want of a scope) is asked about anew, and said as it is.
    const gone = github(false, 'gh: Not Found (HTTP 404)')
    assert.deepEqual(await pushTarget(next, { gh: gone.gh, point: true, kept }), { ok: true, fork: 'brillout-agent/vike', behind: 'gh: Not Found (HTTP 404)' })
    assert.deepEqual(gone.asked, ['api repos/vikejs/vike --jq', 'api -X POST', 'api repos/brillout-agent/vike --jq', 'api -X POST'])
    assert.equal(kept.of('vikejs/vike'), undefined)
    // Kept again once it is brought up, for a day.
    await pushTarget(next, { gh: github(false).gh, point: true, kept })
    assert.equal(kept.of('vikejs/vike'), 'brillout-agent/vike')
    at += FORK_KEPT_MS
    assert.equal(kept.of('vikejs/vike'), undefined)
    // An account that may write to the project has no fork to keep.
    const writer = keptForksIn(join(root, 'writer'), () => at)
    const third = join(folder, '.branches', 'agent-z')
    git(folder, 'worktree', 'add', '-q', '-b', 'agent-z', third)
    assert.deepEqual(await pushTarget(third, { gh: github(true).gh, point: true, kept: writer }), { ok: true })
    assert.equal(writer.of('vikejs/vike'), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("an account given write access to the project since pushes there: a later turn of a session that pushed to its fork is pointed back at the project and keeps the fork no more, so no new session goes back to it; a fork kept while it could not write is dropped", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-fork-')))
  try {
    const { folder, checkout } = project(root)
    let at = Date.parse('2026-12-08T10:00:00Z')
    const kept = keptForksIn(join(root, 'account'), () => at)
    const session = (name: string): string => {
      const dir = join(folder, '.branches', name)
      git(folder, 'worktree', 'add', '-q', '-b', name, dir)
      return dir
    }
    const pushesOf = (cwd: string) => git(cwd, 'remote', 'get-url', '--push', '--all', 'origin').trim().split('\n')
    // While the account could not write to the project, two sessions pushed to its fork, the first's left behind for want of the workflow scope.
    assert.deepEqual(await pushTarget(checkout, { gh: github(false).gh, point: true, kept }), { ok: true, fork: 'brillout-agent/vike' })
    const second = session('agent-y')
    assert.deepEqual(await pushTarget(second, { gh: github(false).gh, point: true, kept }), { ok: true, fork: 'brillout-agent/vike' })
    git(checkout, 'config', '--worktree', 'openagent.forkNeedsWorkflowScope', 'brillout-agent/vike')

    // A day later the account may write to the project. A message to the first session points it back at the project, its mark gone, and keeps the fork no more.
    at += FORK_KEPT_MS
    const turn = github(true)
    assert.deepEqual(await pushTarget(checkout, { gh: turn.gh, point: true, kept }), { ok: true })
    assert.deepEqual(turn.asked, ['api repos/vikejs/vike --jq'], 'its fork is neither asked about nor brought up')
    assert.deepEqual(pushesOf(checkout), ['https://github.com/vikejs/vike.git'])
    assert.equal(behindMark(checkout), '')
    assert.equal(kept.of('vikejs/vike'), undefined)
    // So a new session pushes to the project.
    const fresh = session('agent-z')
    const started = github(true)
    assert.deepEqual(await pushTarget(fresh, { gh: started.gh, point: true, kept }), { ok: true })
    assert.deepEqual(started.asked, ['api repos/vikejs/vike --jq'])
    assert.deepEqual(pushesOf(fresh), ['https://github.com/vikejs/vike.git'])

    // A fork kept less than a day ago, before the account was given the right, is no way for it either: dropped, the session pointed back.
    kept.keep('vikejs/vike', 'brillout-agent/vike')
    assert.deepEqual(await pushTarget(second, { gh: github(true).gh, point: true, kept }), { ok: true })
    assert.deepEqual(pushesOf(second), ['https://github.com/vikejs/vike.git'])
    assert.equal(kept.of('vikejs/vike'), undefined)
    // The project's folder, whose pushes are the person's, pushes where the person set it.
    git(folder, 'remote', 'set-url', '--push', 'origin', 'https://github.com/brillout-agent/vike.git')
    assert.deepEqual(await pushTarget(folder, { gh: github(true).gh, point: true, kept }), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(pushesOf(folder), ['https://github.com/brillout-agent/vike.git'])
    assert.equal(kept.of('vikejs/vike'), undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
