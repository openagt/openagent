import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GhRunner } from './gh.js'
import { needsWorkflowScope, pushTarget } from './fork.js'

// An account that cannot write to the project (brillout-agent on vikejs/vike) pushes to its fork, made ready first.

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' })

/** gh as GitHub answers it for an account that may write to the project or not, and what it was asked; `merge` refuses bringing the fork up, with gh's line. */
function github(canPush: boolean, merge?: string) {
  const asked: string[] = []
  const gh: GhRunner = async args => {
    asked.push(args.slice(0, 3).join(' '))
    if (args[1] === 'repos/vikejs/vike') return `${canPush}\tmain\n`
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
    // Pointed there already: nothing is asked again.
    const again = github(false)
    assert.deepEqual(await pushTarget(checkout, { gh: again.gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(again.asked, [])
    // The project's folder itself is never pointed at the fork: the fork is answered, the push address stays.
    assert.deepEqual(await pushTarget(folder, { gh: github(false).gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.equal(git(folder, 'remote', 'get-url', '--push', 'origin').trim(), 'https://github.com/vikejs/vike.git')
  } finally {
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
    git(checkout, 'config', '--worktree', '--unset', 'remote.origin.pushurl')
    assert.deepEqual(await pushTarget(checkout, { gh: github(false, conflict).gh, point: true }), { ok: true, fork: 'brillout-agent/vike', behind: conflict })
    assert.ok(!needsWorkflowScope(conflict))
    assert.equal(behindMark(checkout), '')
    // Marked again, then brought up: the mark goes.
    git(checkout, 'config', '--worktree', '--unset', 'remote.origin.pushurl')
    await pushTarget(checkout, { gh: github(false, refusal).gh, point: true })
    git(checkout, 'config', '--worktree', '--unset', 'remote.origin.pushurl')
    assert.deepEqual(await pushTarget(checkout, { gh: github(false).gh, point: true }), { ok: true, fork: 'brillout-agent/vike' })
    assert.equal(behindMark(checkout), '')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
