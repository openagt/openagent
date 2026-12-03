import { strict as assert } from 'node:assert'
import { after, test } from 'node:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { excludeFromGit, nodeGitRunner } from '@openagt/git-branches'
import type { RunFound } from '@openagt/hooks'
import { rpcHost } from '@openagt/hooks/testing'
import type { GhRunner } from './gh.js'
import { cliWiring } from './host-accounts.js'
import { mergePr } from './server.js'

// The session page's Merge PR, pressed as the dashboard presses it: the server's `mergePr`, which runs
// the package's `merge` command in this process. Only gh is scripted, as gh behaves: `--auto` on a
// request whose checks are green already merges it at once and says nothing of it.

const RUN = '2026-12-03T13-24-52-938Z'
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
    const checkout = join(folder, '.branches', `agent-${RUN}`)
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

    const found = { record: { id: RUN, status: 'done', startedAt: '2026-12-03T13:24:49.737Z', endedAt: '2026-12-03T13:25:51.322Z', branch: 'agent-footer', baseCommit: base, pr: { number: 8, url: URL } } } as unknown as RunFound
    const host = rpcHost({ root: folder, run: async () => found, gitAccess: async () => ({ env: reach }), record: async () => {} })

    assert.deepEqual(await mergePr(host, { agentId: RUN }), { ok: true, said: 'Merged PR #8.' })
    assert.equal((await plain(['rev-parse', 'HEAD'], folder)).trim(), (await plain(['rev-parse', 'HEAD'], github)).trim(), 'the folder has the merge')
    assert.equal(await plain(['status', '--porcelain'], folder), '', 'and nothing else changed in it')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10 })
  }
})
