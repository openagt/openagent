import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readCallersWith } from '@openagt/team'
import { ACCOUNTS_FRESH_MS, accountsChanged, accountsWiring, githubAccounts, hostAccounts } from './host-accounts.js'
import type { GithubAccounts } from './cli.js'

// OpenAgent's GitHub accounts as the server keeps them: a read asks GitHub once per account, so the
// asks that come every few seconds (each push, each listing) take the last answer.

test('the accounts are read again at most once a minute, and at once after a press changed them', async () => {
  const real = accountsWiring.read
  let reads = 0
  // A read takes a while, as gh's asks of GitHub do: the answer's age is counted from the ask, on
  // the ask's clock, never from when it landed (which once made a minute-old answer look fresh).
  accountsWiring.read = async () => {
    reads++
    await new Promise(resolve => setTimeout(resolve, 20))
    return { accounts: [{ login: 'octo', ok: true, forSessions: true }] } as unknown as GithubAccounts
  }
  try {
    accountsChanged()
    const now = Date.now()
    await githubAccounts(now)
    for (let n = 0; n < 5; n++) await githubAccounts(now + 1_000 * n)
    assert.equal(reads, 1, 'a fresh answer is the answer')
    await githubAccounts(now + ACCOUNTS_FRESH_MS + 1)
    assert.equal(reads, 2, 'a minute old, it is read again behind the answer')
    accountsChanged()
    await githubAccounts(now + ACCOUNTS_FRESH_MS + 2)
    assert.equal(reads, 3, 'a press changed them: read again')
  } finally {
    accountsWiring.read = real
    accountsChanged()
  }
})

test('on a computer shared by a team, a person has their accounts and the shared ones, and no other', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'host-accounts-team-'))
  const env = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = dir
  const real = accountsWiring.read
  accountsWiring.read = async () => ({ accounts: [{ login: 'owner-bot', ok: true, forSessions: true }, { login: 'rom-bot', ok: true, forSessions: false }] }) as unknown as GithubAccounts
  accountsChanged()
  writeFileSync(join(dir, 'openagent-github.json'), JSON.stringify({ forSessions: {}, team: { owners: { 'rom-bot': 'brillout' }, shared: [] } }))
  try {
    readCallersWith(() => ({ login: 'brillout', owner: false, owners: ['suleimansh'] }))
    assert.deepEqual((await hostAccounts())[0]?.logins, ['rom-bot'])
    readCallersWith(() => ({ login: 'suleimansh', owner: true, first: true, owners: ['suleimansh'] }))
    assert.deepEqual((await hostAccounts())[0]?.logins, ['owner-bot'])
  } finally {
    readCallersWith(() => undefined)
    accountsWiring.read = real
    accountsChanged()
    if (env === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = env
    rmSync(dir, { recursive: true, force: true })
  }
})
