import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createHooks, type HandlerError } from '@openagt/hooks'
import { memoryStore } from '@openagt/hooks/testing'
import { gitAccountsOf, type AccountAccess, type GitAccounts } from './plugin.js'

// OpenAgent's accounts at the git hosts, as the modules that keep some answer together: the first that
// answers for a remote or a repository, and one that throws passed over.

/** The accounts of these modules as one, in this order, and what was said of the ones that threw. */
function accountsOf(modules: Record<string, AccountAccess>): { accounts: GitAccounts; said: string[] } {
  const said: string[] = []
  const entries = Object.entries(modules).map(([name, accounts]) => ({ module: { name, hooks: {}, 'git-branches': { accounts } } }))
  const onError = ({ module, hook, error }: HandlerError) => void said.push(`${module} ${hook}: ${(error as Error).message}`)
  return { accounts: gitAccountsOf(createHooks(entries, { store: memoryStore(), onError })), said }
}

const locked = async (): Promise<never> => Promise.reject(new Error('the keychain is locked'))

test('git reaches a remote as the first module with an account for it says; one that throws is told and gone past', async () => {
  const { accounts, said } = accountsOf({
    gitlab: { git: async remote => (remote.includes('gitlab') ? { env: { GIT_ASKPASS: 'gitlab' } } : undefined) },
    broken: { git: locked },
    github: { git: async remote => (remote.includes('github') ? { env: { GH_CONFIG_DIR: '/accounts/a' } } : undefined) },
  })
  assert.deepEqual(await accounts.git('https://github.com/o/r'), { env: { GH_CONFIG_DIR: '/accounts/a' } })
  assert.deepEqual(await accounts.git('https://gitlab.com/o/r'), { env: { GIT_ASKPASS: 'gitlab' } })
  assert.equal(await accounts.git('https://example.com/o/r'), undefined)
  assert.deepEqual(said, ['broken git-branches.accounts: the keychain is locked', 'broken git-branches.accounts: the keychain is locked'])
})

test("the accounts at every host are listed together, without those of a module that throws", async () => {
  const { accounts, said } = accountsOf({
    gitlab: { hosts: async () => [{ host: 'gitlab.com', logins: [] }] },
    broken: { hosts: locked },
    silent: {},
    github: { hosts: async () => [{ host: 'github.com', logins: ['octo-agent'] }] },
  })
  assert.deepEqual(await accounts.hosts(), [{ host: 'gitlab.com', logins: [] }, { host: 'github.com', logins: ['octo-agent'] }])
  assert.deepEqual(said, ['broken git-branches.accounts: the keychain is locked'])
})

test("a session's account is the first module answering for its repository's; a session with no project takes the first given, else the first refusal", async () => {
  const { accounts, said } = accountsOf({
    gitlab: { runAs: async dir => (dir === undefined ? { ok: false, error: 'no gitlab account' } : dir.includes('gitlab') ? { ok: true, login: 'lab', env: { A: 'lab' } } : undefined) },
    broken: { runAs: locked },
    github: { runAs: async (dir, login) => (dir === undefined || dir.includes('github') ? { ok: true, login: login ?? 'hub', env: { A: 'hub' } } : undefined) },
  })
  assert.deepEqual(await accounts.runAs('/repos/gitlab'), { ok: true, login: 'lab', env: { A: 'lab' } })
  assert.deepEqual(await accounts.runAs('/repos/github', 'octo'), { ok: true, login: 'octo', env: { A: 'hub' } })
  assert.equal(await accounts.runAs('/repos/elsewhere'), undefined)
  assert.deepEqual(await accounts.runAs(undefined), { ok: true, login: 'hub', env: { A: 'hub' } })
  assert.equal(said.length, 3, 'asked for each repository past gitlab, and with none')
  const refuses = (error: string): AccountAccess => ({ runAs: async () => ({ ok: false, error }) })
  assert.deepEqual(await accountsOf({ a: refuses('first'), b: refuses('second') }).accounts.runAs(undefined), { ok: false, error: 'first' })
})

test('the people behind commit emails, and the commit a pull request merged as, are the first module answering for the repository says; nobody, and not merged, where none does', async () => {
  const { accounts } = accountsOf({
    gitlab: { people: async dir => (dir.includes('gitlab') ? [] : undefined) },
    github: {
      people: async (dir, emails) => (dir.includes('github') ? emails.map(email => ({ email, login: email.split('@')[0]! })) : undefined),
      mergeCommit: async (dir, _branch, number) => (dir.includes('github') ? { pending: false, commit: `merge-of-${number}` } : undefined),
    },
  })
  assert.deepEqual(await accounts.people('/repos/github', ['ada@x.dev']), [{ email: 'ada@x.dev', login: 'ada' }])
  assert.deepEqual(await accounts.people('/repos/gitlab', ['ada@x.dev']), [])
  assert.deepEqual(await accounts.people('/repos/elsewhere', ['ada@x.dev']), [])
  assert.deepEqual(await accounts.mergeCommit('/repos/github', 'agent-x', 7), { pending: false, commit: 'merge-of-7' })
  assert.deepEqual(await accounts.mergeCommit('/repos/elsewhere', 'agent-x', 7), { pending: false })
})

test('a branch is pushed as the first module answering for the repository pushes it; none where none does; one that answers and fails is said, never left to a push elsewhere', async () => {
  const { accounts } = accountsOf({
    gitlab: { push: async dir => (dir.includes('gitlab') ? { ok: true } : undefined) },
    github: {
      push: async (dir, branch) => {
        if (dir.includes('broken')) throw new Error('GitHub not reached')
        return dir.includes('github') ? { ok: true, fork: `agent/${branch}` } : undefined
      },
    },
    elsewhere: { push: async dir => (dir.includes('broken') ? { ok: true } : undefined) },
  })
  assert.deepEqual(await accounts.push('/repos/github', 'b'), { ok: true, fork: 'agent/b' })
  assert.deepEqual(await accounts.push('/repos/gitlab', 'b'), { ok: true })
  assert.equal(await accounts.push('/repos/elsewhere', 'b'), undefined)
  assert.deepEqual(await accounts.push('/repos/broken', 'b'), { ok: false, error: 'GitHub not reached' })
})
