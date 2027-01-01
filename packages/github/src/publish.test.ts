import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeGitRunner, type GitRunner } from '@openagt/git'
import type { PushTarget } from './fork.js'
import { githubModule } from './module.js'
import { pushAsAccount } from './publish.js'

// A person's push of a branch (Open PR, Update PR, Publish branch) goes where the account pushes: to the
// project where it may write there, else to its fork, made ready first. GitHub is a folder of bare
// repositories here, `https://github.com/<owner>/<repo>.git` rewritten to it for every push.

const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' })

/** A GitHub of bare repositories, vikejs/vike's two accounts' forks among them; a project's folder of vikejs/vike with a session's checkout on branch agent-x, one commit ahead. */
async function world(root: string): Promise<{ hub: string; folder: string; checkout: string; heads: (repo: string) => string[] }> {
  const hub = join(root, 'hub')
  for (const repo of ['vikejs/vike', 'brillout-agent/vike', 'someone-agent/vike']) {
    await mkdir(join(hub, repo + '.git'), { recursive: true })
    git(join(hub, repo + '.git'), 'init', '-q', '--bare', '-b', 'main')
  }
  const folder = join(root, 'vike')
  git(root, 'init', '-q', '-b', 'main', folder)
  git(folder, 'commit', '-q', '--allow-empty', '-m', 'first')
  git(folder, 'remote', 'add', 'origin', 'https://github.com/vikejs/vike.git')
  const checkout = join(folder, '.branches', 'agent-x')
  git(folder, 'worktree', 'add', '-q', '-b', 'agent-x', checkout)
  git(checkout, 'commit', '-q', '--allow-empty', '-m', 'the work')
  const heads = (repo: string) => git(join(hub, repo + '.git'), 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean)
  return { hub, folder, checkout, heads }
}

/** git as the account, every push to GitHub going to `hub` instead. */
const toHub = (hub: string): GitRunner => {
  const real = nodeGitRunner()
  return (args, cwd) => real(args[0] === 'push' ? ['-c', `url.${hub}/.insteadOf=https://github.com/`, ...args] : args, cwd)
}

const toFork = async (): Promise<PushTarget> => ({ ok: true, fork: 'brillout-agent/vike' })

test("an account that cannot write to the project pushes to its fork: from the project's folder whose shared push address is another account's fork, by the fork's address; from one that pushes there itself, as its own push, its clean rule kept", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'publish-')))
  try {
    const { hub, folder, checkout, heads } = await world(root)
    // Another account's agent set the project's shared push address to its own fork.
    git(folder, 'config', 'remote.origin.pushurl', 'https://github.com/someone-agent/vike.git')
    assert.deepEqual(await pushAsAccount(folder, 'agent-x', toHub(hub), toFork), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual([heads('brillout-agent/vike'), heads('someone-agent/vike'), heads('vikejs/vike')], [['agent-x'], [], []])

    // A folder that pushes to the account's fork itself: its own push, which pushes the branch's checkout under its clean rule.
    git(folder, 'config', 'remote.origin.pushurl', 'https://github.com/brillout-agent/vike.git')
    await writeFile(join(checkout, 'left.txt'), 'not committed')
    assert.deepEqual(await pushAsAccount(folder, 'agent-x', toHub(hub), toFork), { ok: false, error: 'agent-x has uncommitted work; commit or delete it, then push' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('an account that may write to the project pushes there; where the fork cannot be made ready, or a fork left behind refuses the push for the workflow scope, the same lines as Open PR says', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'publish-')))
  try {
    const { hub, folder, heads } = await world(root)
    assert.deepEqual(await pushAsAccount(folder, 'agent-x', toHub(hub), async () => ({ ok: true })), { ok: true })
    assert.deepEqual(heads('vikejs/vike'), ['agent-x'])

    const refused = 'your GitHub account cannot write to vikejs/vike, and its fork could not be made ready: HTTP 403'
    assert.deepEqual(await pushAsAccount(folder, 'agent-x', toHub(hub), async () => ({ ok: false, error: refused })), { ok: false, error: refused })

    // GitHub refuses a push to a fork that lacks the project's newer workflow files, for a token without the scope.
    const hook = join(hub, 'brillout-agent/vike.git', 'hooks', 'pre-receive')
    await writeFile(hook, "#!/bin/sh\necho 'refusing to allow an OAuth App to create or update workflow `.github/workflows/ci.yml` without `workflow` scope' >&2\nexit 1\n")
    await chmod(hook, 0o755)
    const behind = await pushAsAccount(folder, 'agent-x', toHub(hub), async () => ({ ok: true, fork: 'brillout-agent/vike', behind: 'HTTP 422: refusing to allow an OAuth App to create or update workflow without `workflow` scope' }))
    assert.equal(behind.ok, false)
    assert.match(behind.ok ? '' : behind.error, /^agent-x could not be pushed: GitHub refused it: the fork brillout-agent\/vike is behind the project/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a person's Publish branch asks the module: a repository on GitHub is pushed as the account sessions use, where it pushes; one elsewhere is none of its; with no account, refused", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'publish-')))
  try {
    const { hub, folder, heads } = await world(root)
    const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${hub}/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/' }
    const asked: Record<string, string>[] = []
    const push = (reach: () => Promise<{ env: Record<string, string> } | undefined>) =>
      githubModule({ onGithub: async dir => dir === folder, reach, pushTarget: async (_cwd, given) => (asked.push(given), toFork()) }).git.accounts!.push!
    assert.deepEqual(await push(async () => ({ env }))(folder, 'agent-x'), { ok: true, fork: 'brillout-agent/vike' })
    assert.deepEqual(heads('brillout-agent/vike'), ['agent-x'])
    assert.deepEqual(asked, [env], 'the fork made ready as the same account')
    assert.equal(await push(async () => ({ env }))(join(root, 'elsewhere'), 'agent-x'), undefined)
    assert.deepEqual(await push(async () => undefined)(folder, 'agent-x'), { ok: false, error: 'OpenAgent could not use any account to push this branch. Add one in Settings › Accounts or, if there is one, check your connection and try again.' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
