import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { afterEach, beforeEach, test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { excludeFromGit, nodeGitRunner } from '@openagt/git'
import { rpcHost } from '@openagt/ui/testing'
import { pluginsWithSessions, sessionSummary } from '@openagt/sessions/testing'
import { accountsChanged } from './host-accounts.js'
import { cachedChecks } from './pulls.js'
import type { GhRunner } from './gh.js'
import type { GithubAccounts } from './cli.js'
import { clearCache } from './cache.js'
import { accountsWiring, cliWiring } from './host-accounts.js'
import type { ChecksSource } from './pulls.js'
import { isAccessRefusal } from './merger.js'
import { fixPr, mergePr, pullRequest } from './server.js'

// Merge PR on a computer whose GitHub accounts may only read the project (an agent account working
// through its fork): the bar names the account that will merge, or sends the person to GitHub and
// says why, and the press never shows GitHub's own refusal. gh is scripted: each account's token
// says who it is, and GitHub gives write access to the accounts in `writers`. The ruleset of `main`,
// where there is one (`allowed`), lets only the accounts it names merge there.

const SESSION = '2026-12-04T01-00-00-000Z'
const URL = 'https://github.com/o/r/pull/8'

let root: string
let folder: string
let writers: Set<string>
let allowed: Set<string> | undefined
let base: string
let merged: string[]
const readAccounts = accountsWiring.read

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'github-merger-')))
  clearCache()
  accountsChanged()
  writers = new Set()
  allowed = undefined
  base = 'main'
  merged = []
  const git = nodeGitRunner()
  const bare = join(root, 'remote.git')
  await git(['init', '-q', '--bare', '-b', 'main', bare], root)
  folder = join(root, 'project')
  await git(['clone', '-q', bare, folder], root)
  await git(['config', 'user.email', 't@t'], folder)
  await git(['config', 'user.name', 't'], folder)
  await writeFile(join(folder, 'README.md'), '# r\n')
  await git(['add', '-A'], folder)
  await git(['commit', '-q', '-m', 'first'], folder)
  await git(['push', '-q', 'origin', 'HEAD:main'], folder)
  await git(['remote', 'set-url', 'origin', 'https://github.com/o/r.git'], folder)
  const checkout = join(folder, '.branches', `agent-${SESSION}`)
  await git(['worktree', 'add', '-q', '-b', 'agent-footer', checkout], folder)
  await excludeFromGit(folder, '/.branches', undefined, git)
  await writeFile(join(checkout, 'footer.md'), 'footer\n')
  await git(['add', '-A'], checkout)
  await git(['commit', '-q', '-m', 'Add a footer'], checkout)
  const config = join(root, 'config')
  for (const login of ['reader', 'writer']) {
    await mkdir(join(config, 'openagent-github', login), { recursive: true })
    await writeFile(join(config, 'openagent-github', login, 'hosts.yml'), 'github.com:\n')
  }
  const gh: GhRunner = async (args, _cwd, env = {}) => {
    const token = env['GH_TOKEN'] ?? ''
    if (args[0] === '--version') return 'gh version 2'
    if (args[0] === 'auth' && args[1] === 'token') return `tok-${basename(env['GH_CONFIG_DIR'] ?? '')}\n`
    if (args[0] === 'api' && args.includes('user')) return `${token.slice('tok-'.length)}\t1\t\n`
    if (args[0] === 'api' && args[1] === 'repos/o/r') return `${writers.has(token.slice('tok-'.length))}\tmain\n`
    if (args[0] === 'api' && args[1] === 'repos/o/r/rules/branches/main?per_page=100') return allowed !== undefined ? '1\n' : ''
    if (args[0] === 'api' && args[1] === 'repos/o/r/rules/branches/dev?per_page=100') return ''
    if (args[0] === 'api' && args[1] === 'repos/o/r/rulesets/1') return JSON.stringify({ name: 'Protect main', bypass: allowed?.has(token.slice('tok-'.length)) ? 'always' : 'never', url: 'https://github.com/o/r/rules/1' })
    if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify([{ number: 8, url: URL, state: 'OPEN', title: 'Add a footer', isDraft: false, headRefName: 'agent-footer', headRefOid: 'abc', baseRefName: base, createdAt: '2026-12-04T01:00:30Z' }])
    if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ state: 'OPEN', isDraft: false })
    if (args[0] === 'pr' && args[1] === 'merge') {
      merged.push(token.slice('tok-'.length))
      return ''
    }
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  cliWiring.deps = { gh, env: { XDG_CONFIG_HOME: config, HOME: root } }
  // The reader is the account sessions use.
  accountsWiring.read = async () =>
    ({ accounts: [{ login: 'reader', ok: true, forSessions: true }, { login: 'writer', ok: true, forSessions: false }] }) as unknown as GithubAccounts
})

afterEach(async () => {
  cliWiring.deps = {}
  accountsWiring.read = readAccounts
  accountsChanged()
  await rm(root, { recursive: true, force: true, maxRetries: 10 })
})

function host() {
  const found = sessionSummary({ id: SESSION, status: 'done', startedAt: '2026-12-04T01:00:00.000Z', endedAt: '2026-12-04T01:00:40.000Z', branch: 'agent-footer', pr: { number: 8, url: URL } })
  return rpcHost({ root: folder, plugins: pluginsWithSessions({ list: async () => [found], record: async () => {} }) })
}

test('an account here may merge: the bar names it, and the press merges as it, not as the account sessions use', async () => {
  writers.add('writer')
  const read = await pullRequest(host(), { sessionId: SESSION })
  assert.equal(read.merge, true)
  assert.equal(read.mergeAs, 'writer')
  assert.equal(read.mergeOnGithub, undefined)
  assert.deepEqual(await mergePr(host(), { sessionId: SESSION }), { ok: true, said: 'PR #8 merges when its checks pass.' })
  assert.deepEqual(merged, ['writer'])
})

test('no account here may merge: the bar sends the person to GitHub and says why, and a press says it in the same words, asking GitHub nothing', async () => {
  const read = await pullRequest(host(), { sessionId: SESSION })
  assert.deepEqual(read.mergeOnGithub, {
    note: 'OpenAgent’s accounts can’t merge',
    why: 'None of OpenAgent’s GitHub accounts (@reader, @writer) has write access to o/r, so none can merge PR #8. Merge it on GitHub with an account that can.',
  })
  assert.equal(read.mergeAs, undefined)
  assert.deepEqual(await mergePr(host(), { sessionId: SESSION }), { ok: false, error: read.mergeOnGithub?.why })
  assert.deepEqual(merged, [])
})

test("GitHub's refusal of a merge is said to be about access only when it is: gh names the call it made after any of them", () => {
  assert.equal(isAccessRefusal('GraphQL: octo does not have the correct permissions to execute `MergePullRequest` (mergePullRequest)'), true)
  for (const why of ['Base branch was modified. Review and try the merge again.', 'At least 1 approving review is required by reviewers with write access.']) assert.equal(isAccessRefusal(`GraphQL: ${why} (mergePullRequest)`), false, why)
})

test('the one account here may only read: it is named', async () => {
  accountsWiring.read = async () => ({ accounts: [{ login: 'reader', ok: true, forSessions: true }] }) as unknown as GithubAccounts
  const read = await pullRequest(host(), { sessionId: SESSION })
  assert.deepEqual(read.mergeOnGithub, {
    note: '@reader can’t merge',
    why: '@reader, OpenAgent’s GitHub account, has no write access to o/r, so it can’t merge PR #8. Merge it on GitHub with an account that can.',
  })
})

test('a ruleset lets only some accounts merge into the branch: one it lets is named and merges; where it lets none, the bar says why, by account; a request into another branch is merged (#3225)', async () => {
  writers.add('reader').add('writer')
  allowed = new Set(['writer'])
  assert.equal((await pullRequest(host(), { sessionId: SESSION })).mergeAs, 'writer')

  clearCache()
  allowed = new Set()
  writers.delete('reader')
  const none = await pullRequest(host(), { sessionId: SESSION })
  assert.deepEqual(none.mergeOnGithub, {
    note: 'OpenAgent’s accounts can’t merge',
    why: 'None of OpenAgent’s GitHub accounts can merge PR #8: @reader has no write access to o/r; @writer is forbidden to merge by the ruleset “Protect main” of o/r. Merge it on GitHub with an account that can.',
  })
  assert.deepEqual(await mergePr(host(), { sessionId: SESSION }), { ok: false, error: none.mergeOnGithub?.why })
  assert.deepEqual(merged, [])

  clearCache()
  base = 'dev'
  assert.equal((await pullRequest(host(), { sessionId: SESSION })).mergeAs, 'writer')
})

test('GitHub does not say what an account may do: Merge PR is offered as before, naming no account', async () => {
  const gh = cliWiring.deps.gh!
  cliWiring.deps = { ...cliWiring.deps, gh: async (args, cwd, env, input) => (args[0] === 'api' && args[1] === 'repos/o/r' ? Promise.reject(new Error('HTTP 502')) : gh(args, cwd, env, input)) }
  const read = await pullRequest(host(), { sessionId: SESSION })
  assert.equal(read.merge, true)
  assert.equal(read.mergeAs, undefined)
  assert.equal(read.mergeOnGithub, undefined)
})

test("a failed check or a conflict: the bar's first press asks the agent to fix it, unless a press here asked it already", async () => {
  writers.add('writer')
  const checks = async (read: Awaited<ReturnType<ChecksSource>>) => {
    clearCache()
    await cachedChecks(folder, 'o/r', { read: async () => read })
  }
  await checks([{ url: URL, checks: [{ name: 'lint', state: 'passed' }] }])
  assert.equal((await pullRequest(host(), { sessionId: SESSION })).fix, undefined, 'all passed: nothing to fix')
  await checks([{ url: URL, checks: [{ name: 'lint', state: 'passed' }, { name: 'test', state: 'failed' }] }])
  const failed = await pullRequest(host(), { sessionId: SESSION })
  assert.deepEqual(failed.fix, { failed: 1 })
  assert.equal(failed.mergeAs, 'writer', 'its merge is still offered, under the arrow')
  await checks([{ url: URL, checks: [{ name: 'lint', state: 'passed' }], conflictsWith: 'main' }])
  const conflict = await pullRequest(host(), { sessionId: SESSION })
  assert.deepEqual([conflict.fix, conflict.conflictsWith], [{ conflictsWith: 'main', failed: 0 }, 'main'])

  // A press here asked it: not offered again while the agent starts on it.
  const asking = { ...host(), say: async () => {} }
  assert.deepEqual(await fixPr(asking, { sessionId: SESSION, url: URL }), { ok: true })
  assert.equal((await pullRequest(asking, { sessionId: SESSION })).fix, undefined)
})
