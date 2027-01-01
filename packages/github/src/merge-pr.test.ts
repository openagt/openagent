import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { excludeFromGit, nodeGitRunner } from '@openagt/git'
import type { GitPlugin } from '@openagt/git/plugin'
import { fakePlugins } from '@openagt/plugins/testing'
import { rpcHost } from '@openagt/ui/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import type { GhRunner } from './gh.js'
import { cliWiring } from './host-accounts.js'
import { mergePr, pullRequest } from './server.js'

// The session page's Merge PR, pressed as the dashboard presses it: the server's `mergePr`, which runs
// the package's `merge` command in this process. Only gh is scripted, as gh behaves: `--auto` on a
// request whose checks are green already merges it at once and says nothing of it.

const SESSION = '2026-12-03T13-24-52-938Z'
const URL = 'https://github.com/o/r/pull/8'

after(() => {
  cliWiring.deps = {}
})

test("Merge PR on a request that is green already merges it, and the project's folder, clean on main, comes up to the merge", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-merge-pr-')))
  try {
    const plain = nodeGitRunner()
    const bare = join(root, 'remote.git')
    await plain(['init', '-q', '--bare', '-b', 'main', bare], root)
    // GitHub's address, reached at the bare repository: by the account's git and the command's alike.
    const reach = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${bare}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/o/r.git' }
    const git = nodeGitRunner(reach)
    const clone = async (dir: string) => {
      await plain(['clone', '-q', bare, dir], root)
      await plain(['config', 'user.email', 't@t'], dir)
      await plain(['config', 'user.name', 't'], dir)
      await plain(['remote', 'set-url', 'origin', 'https://github.com/o/r.git'], dir)
    }
    const github = join(root, 'github')
    await clone(github)
    await writeFile(join(github, 'README.md'), '# r\n')
    await plain(['add', '-A'], github)
    await plain(['commit', '-q', '-m', 'first'], github)
    await git(['push', '-q', 'origin', 'HEAD:main'], github)
    const folder = join(root, 'project')
    await clone(folder)
    const base = (await plain(['rev-parse', 'HEAD'], folder)).trim()
    // The session's work, on its branch in its checkout; the folder stays on main, clean.
    const checkout = join(folder, '.branches', `agent-${SESSION}`)
    await plain(['worktree', 'add', '-q', '-b', 'agent-footer', checkout], folder)
    await excludeFromGit(folder, '/.branches', undefined, plain)
    await writeFile(join(checkout, 'footer.md'), 'footer\n')
    await plain(['add', '-A'], checkout)
    await plain(['commit', '-q', '-m', 'Add a footer'], checkout)

    let state = 'OPEN'
    const gh: GhRunner = async args => {
      if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify([{ number: 8, url: URL, state, title: 'Add a footer', isDraft: false, headRefName: 'agent-footer', headRefOid: 'abc', createdAt: '2026-12-03T13:25:40Z' }])
      if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ state, isDraft: false })
      if (args[0] === 'pr' && args[1] === 'merge' && state === 'OPEN') {
        // Green already: gh merges at once, `--auto` or not, and exits as it does for an arming.
        await writeFile(join(github, 'footer.md'), 'footer\n')
        await plain(['add', '-A'], github)
        await plain(['commit', '-q', '-m', 'Add a footer (#8)'], github)
        await git(['push', '-q', 'origin', 'HEAD:main'], github)
        state = 'MERGED'
        return ''
      }
      throw new Error(`unexpected gh ${args.join(' ')}`)
    }
    cliWiring.deps = { gh, git, env: { XDG_CONFIG_HOME: '/cfg', GH_CONFIG_DIR: '/cfg/openagent-github/octo' } }

    const found = sessionSummary({ id: SESSION, status: 'done', startedAt: '2026-12-03T13:24:49.737Z', endedAt: '2026-12-03T13:25:51.322Z', branch: 'agent-footer', facts: { 'git-branches': { baseCommit: base } }, pr: { number: 8, url: URL } })
    const host = rpcHost({ root: folder, plugins: pluginsWithSessions<GitPlugin>({ list: async () => [found], record: async () => {} }, { git: { accounts: { git: async () => ({ env: reach }) } } }) })

    assert.deepEqual(await mergePr(host, { sessionId: SESSION }), { ok: true, said: 'Merged PR #8.' })
    assert.equal((await plain(['rev-parse', 'HEAD'], folder)).trim(), (await plain(['rev-parse', 'HEAD'], github)).trim(), 'the folder has the merge')
    assert.equal(await plain(['status', '--porcelain'], folder), '', 'and nothing else changed in it')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})

test("an earlier request of the session's, by its number, offers its own merge and is merged alone; the session's last, or one not its, is not merged that way", async () => {
  // Session 2026-12-06T01-07-12-057Z opened #2515, then #2516 on a branch of its own: both open. Its bar merged only the last.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'github-merge-earlier-')))
  try {
    const plain = nodeGitRunner()
    const bare = join(root, 'remote.git')
    await plain(['init', '-q', '--bare', '-b', 'main', bare], root)
    const reach = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${bare}.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/o/r.git' }
    const folder = join(root, 'project')
    await plain(['init', '-q', '-b', 'main', folder], root)
    await plain(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'first'], folder)
    await plain(['remote', 'add', 'origin', 'https://github.com/o/r.git'], folder)
    await nodeGitRunner(reach)(['push', '-q', 'origin', 'HEAD:main'], folder)

    const states: Record<number, string> = { 2515: 'OPEN', 2516: 'OPEN' }
    const branches: Record<number, string> = { 2515: 'agent-first-task', 2516: 'agent-second-task' }
    const row = (number: number) => ({ number, url: `https://github.com/o/r/pull/${number}`, state: states[number], title: `Task ${number}`, isDraft: false, headRefName: branches[number], headRefOid: `head${number}`, createdAt: '2026-12-06T01:20:00Z', additions: 3, deletions: 1 })
    const merged: string[] = []
    const gh: GhRunner = async args => {
      if (args[0] === 'pr' && args[1] === 'list') {
        const head = args.indexOf('--head')
        return JSON.stringify([2516, 2515].filter(number => head < 0 || branches[number] === args[head + 1]).map(row))
      }
      const number = Number(args[2])
      if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ state: states[number], isDraft: false })
      if (args[0] === 'pr' && args[1] === 'merge' && number === 2516) throw new Error('GraphQL: Pull request Auto merge is not allowed for this repository (enablePullRequestAutoMerge)')
      if (args[0] === 'pr' && args[1] === 'merge' && states[number] === 'OPEN') {
        merged.push(String(number))
        states[number] = 'MERGED'
        return ''
      }
      throw new Error(`unexpected gh ${args.join(' ')}`)
    }
    cliWiring.deps = { gh, git: nodeGitRunner(reach), env: { XDG_CONFIG_HOME: '/cfg', GH_CONFIG_DIR: '/cfg/openagent-github/octo' } }
    const RUN2 = '2026-12-06T01-07-12-057Z'
    const pr = (number: number) => ({ number, url: `https://github.com/o/r/pull/${number}` })
    const found = sessionSummary({ id: RUN2, status: 'done', startedAt: '2026-12-06T01:07:12.057Z', endedAt: '2026-12-06T01:30:00.000Z', branch: 'agent-second-task', pr: pr(2516), earlierPrs: [pr(2515)] })
    const host = rpcHost({ root: folder, plugins: pluginsWithSessions<GitPlugin>({ list: async () => [found], record: async () => {} }, { git: { accounts: { git: async () => ({ env: reach }) } } }) })

    const offered = await pullRequest(host, { sessionId: RUN2, pr: 2515 })
    assert.equal(offered.pr?.number, 2515)
    assert.equal(offered.merge, true, 'its merge is offered')
    assert.equal(offered.open ?? offered.update, undefined, "nothing of the branch's: that is the last request's row")
    assert.deepEqual(await pullRequest(host, { sessionId: RUN2, pr: 2516 }), {}, "the session's last request is its project row's, not an earlier one")
    assert.deepEqual(await pullRequest(host, { sessionId: RUN2, pr: 99 }), {}, 'a number not its own is nothing')

    assert.deepEqual(await mergePr(host, { sessionId: RUN2, pr: 2515 }), { ok: true, said: 'Merged PR #2515.' })
    assert.deepEqual(merged, ['2515'], 'that request alone')
    assert.deepEqual(await mergePr(host, { sessionId: RUN2, pr: 99 }), { ok: false, error: 'This session has no pull request to merge.' })

    // Left to the package's own watcher, where the repository has no auto-merge: said while it waits, and once it gave up the merge is offered again.
    const [path, gate] = [process.env['PATH'], join(root, 'answer')]
    await writeFile(join(root, 'gh'), `#!/bin/sh\nwhile [ ! -e '${gate}' ]; do sleep 0.05; done\nexit 1\n`, { mode: 0o755 })
    process.env['PATH'] = `${root}:${path}`
    try {
      assert.deepEqual(await mergePr(host, { sessionId: RUN2 }), { ok: true, said: 'PR #2516 merges when its checks pass.' })
    } finally {
      process.env['PATH'] = path
    }
    assert.equal((await pullRequest(host, { sessionId: RUN2 })).armed, true)
    await writeFile(gate, '')
    let bar = await pullRequest(host, { sessionId: RUN2 })
    for (let tries = 0; bar.armed && tries < 200; tries++, bar = await pullRequest(host, { sessionId: RUN2 })) await new Promise(resolve => setTimeout(resolve, 50))
    assert.deepEqual([bar.armed, bar.merge], [undefined, true])
    const after = await pullRequest(host, { sessionId: RUN2, pr: 2515 })
    assert.deepEqual([after.pr?.state, after.merge], ['MERGED', undefined], 'merged here: said so at once, whatever GitHub lists meanwhile, and no merge offered again')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
