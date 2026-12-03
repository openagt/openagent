import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GhRunner } from './gh.js'
import { pushTarget } from './fork.js'

// An account that cannot write to the project (brillout-agent on vikejs/vike) pushes to its fork, made ready first.

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' })

/** gh as GitHub answers it for an account that may write to the project or not, and what it was asked. */
function github(canPush: boolean) {
  const asked: string[] = []
  const gh: GhRunner = async args => {
    asked.push(args.slice(0, 3).join(' '))
    if (args[1] === 'repos/vikejs/vike') return `${canPush}\tmain\n`
    if (args.includes('repos/vikejs/vike/forks')) return 'brillout-agent/vike\n'
    return ''
  }
  return { gh, asked }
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
