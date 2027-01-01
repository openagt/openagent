import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { accountsChanged, accountsWiring, githubAccounts } from './host-accounts.js'
import type { GithubAccounts } from './cli.js'

// Adding an account: once the person said yes at GitHub, the dialog that waits for it sees the
// account at its next ask, not when the last answer has aged a minute.

test('while a login is under way every ask is read anew, and the account the yes added is the next answer', async () => {
  const real = accountsWiring.read
  let reads = 0
  let approved = false
  accountsWiring.read = async () => {
    reads++
    return (approved ? { accounts: [{ login: 'octo', ok: true, forSessions: true }] } : { accounts: [], loggingIn: { code: 'ABCD-1234', url: 'https://github.com/login/device' } }) as unknown as GithubAccounts
  }
  try {
    accountsChanged()
    const now = Date.now()
    assert.ok((await githubAccounts(now)).loggingIn, 'the login is under way')
    assert.ok((await githubAccounts(now + 2_000)).loggingIn)
    assert.equal(reads, 2, 'a login under way: read again at the next ask')
    approved = true
    assert.deepEqual((await githubAccounts(now + 4_000)).accounts.map(account => account.login), ['octo'], 'the yes is seen two seconds on')
    // Settled: the last answer stands for a minute again.
    await githubAccounts(now + 6_000)
    assert.equal(reads, 3)
  } finally {
    accountsWiring.read = real
    accountsChanged()
  }
})
