import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { homedir } from 'node:os'
import { test } from 'node:test'
import { gitAccountsWith } from './git-accounts.js'

// OpenAgent's GitHub accounts, used outside a run. A push as one is tested in `publish.test.ts`.

const SHOP = '/projects/shop'
const onGithub = async (dir: string): Promise<boolean> => dir === SHOP

test('git work outside a run reaches a repository on GitHub as the account runs use, and no repository elsewhere', async () => {
  const access = { env: { GH_TOKEN: 'token' } }
  const { git } = gitAccountsWith({ reach: async () => access })
  assert.deepEqual(await git('https://github.com/me/shop.git'), access)
  assert.deepEqual(await git('git@github.com:me/shop.git'), access)
  assert.equal(await git('https://gitlab.com/me/shop.git'), undefined)
  assert.equal(await gitAccountsWith({ reach: async () => undefined }).git('https://github.com/me/shop.git'), undefined)
})

test("outside a run, whether a run could work as an account is asked in a project on GitHub, and in a session with no project in the person's home folder; a project elsewhere is not GitHub's", async () => {
  const asked: string[] = []
  const { runAs } = gitAccountsWith({
    onGithub,
    runAs: async (dir, login) => (asked.push(`${dir} ${login ?? 'runs'}`), login === 'stranger' ? { ok: false, error: 'OpenAgent has no account stranger' } : { ok: true, login: login ?? 'octo-agent', env: { GH_TOKEN: 'token' } }),
  })
  assert.deepEqual(await runAs(SHOP), { ok: true, login: 'octo-agent', env: { GH_TOKEN: 'token' } })
  assert.deepEqual(await runAs(undefined, 'stranger'), { ok: false, error: 'OpenAgent has no account stranger' })
  assert.equal(await runAs('/projects/elsewhere', 'octo-agent'), undefined)
  assert.deepEqual(asked, [`${SHOP} runs`, `${homedir()} stranger`])
})

test('the people behind commit emails are asked of GitHub for a project on GitHub alone; nobody while GitHub cannot say', async () => {
  const { people } = gitAccountsWith({ onGithub, people: async (_dir, emails) => emails.map(email => ({ email, login: 'rom' })) })
  assert.deepEqual(await people(SHOP, ['rom@y.dev']), [{ email: 'rom@y.dev', login: 'rom' }])
  assert.deepEqual(await people('/projects/elsewhere', ['rom@y.dev']), [])
  const away = gitAccountsWith({ onGithub, people: async () => Promise.reject(new Error('GitHub not reached')) })
  assert.deepEqual(await away.people(SHOP, ['rom@y.dev']), [])
})

test('a pull request of a project elsewhere is not merged, and nothing is asked', async () => {
  assert.deepEqual(await gitAccountsWith({ onGithub }).mergeCommit('/projects/elsewhere', 'agent-x', 7), { pending: false })
})

test('a push that fails is said, never thrown', async () => {
  const { push } = gitAccountsWith({ onGithub, reach: async () => ({ env: {} }), pushTarget: async () => Promise.reject(new Error('GitHub not reached')) })
  assert.deepEqual(await push(SHOP, 'agent-x'), { ok: false, error: 'GitHub not reached' })
})
