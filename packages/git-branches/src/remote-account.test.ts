import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { GitRunner } from '@openagt/hooks'
import { accountGit, type RemoteAccount } from './remote-account.js'

const ACCOUNT: RemoteAccount = {
  login: 'octo-agent',
  host: 'github.com',
  config: [
    ['credential.https://github.com.helper', '!f() { GH_CONFIG_DIR=/x gh auth git-credential "$@"; }; f'],
    ['url.https://github.com/.insteadOf', 'git@github.com:'],
  ],
}

/** git as a fake: origin is `url`; every other call is written down. */
function fakeGit(url: string): { git: GitRunner; calls: string[][] } {
  const calls: string[][] = []
  const git: GitRunner = async args => {
    if (args.join(' ') === 'remote get-url origin') return `${url}\n`
    calls.push(args)
    return ''
  }
  return { git, calls }
}

test("a push to a repository at a host goes as the account: the person's credential helpers dropped, the account's settings in their place", async () => {
  const { git, calls } = fakeGit('git@github.com:me/agent.git')
  await accountGit(git, ACCOUNT)(['push', '-q', 'origin', 'HEAD:refs/heads/main'], '/repo')
  assert.deepEqual(calls, [['-c', 'credential.helper=', '-c', `credential.https://github.com.helper=${ACCOUNT.config[0]![1]}`, '-c', 'url.https://github.com/.insteadOf=git@github.com:', 'push', '-q', 'origin', 'HEAD:refs/heads/main']])
})

test('a repository at another host is refused, and git is never asked to go', async () => {
  for (const args of [['push', 'origin', 'main'], ['fetch', '-q', 'origin', 'main'], ['ls-remote', '--heads', 'origin']]) {
    const { git, calls } = fakeGit('https://gitlab.com/me/agent.git')
    await assert.rejects(accountGit(git, ACCOUNT)(args, '/repo'), /@octo-agent is at github\.com/)
    assert.deepEqual(calls, [])
  }
})

test('a repository in a folder on this disk asks no login and goes as it is; other commands are untouched', async () => {
  const { git, calls } = fakeGit('/Users/me/agent.git')
  await accountGit(git, ACCOUNT)(['push', 'origin', 'main'], '/repo')
  await accountGit(git, ACCOUNT)(['commit', '-m', 'x'], '/repo')
  assert.deepEqual(calls, [['push', 'origin', 'main'], ['commit', '-m', 'x']])
})
