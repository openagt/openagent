import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { ProjectRef } from '@openagt/plugins'
import { fakeSession } from '@openagt/sessions/testing'
import { inSession } from './in-session.js'

// github's part of a session (`in-session.ts`): what it answers, put on the session's context at its moments.

const SHOP: ProjectRef = { id: 'shop', name: 'shop', dir: '/projects/shop' }
const PR_12 = { number: 12, url: 'https://github.com/me/shop/pull/12' }

test('the account a session works as: its environment gets what the account needs, and its facts its login, beside what they had', async () => {
  const ctx = fakeSession({ project: SHOP, env: { LANG: 'C' }, facts: { github: { pr: PR_12 } } })
  await inSession({ onGithub: async () => true, workAs: async () => ({ login: 'octo', env: { GH_TOKEN: 'token' } }) }).start!(ctx)
  assert.deepEqual(ctx.env, { LANG: 'C', GH_TOKEN: 'token' })
  assert.deepEqual(ctx.facts.github, { pr: PR_12, account: 'octo' })

  const elsewhere = fakeSession({ project: SHOP })
  await inSession({ onGithub: async () => false }).start!(elsewhere)
  assert.deepEqual([elsewhere.env, elsewhere.facts], [{}, {}])
})

test("only a session that works as an account of OpenAgent's is told to name the humans in its commits, and to open what it posts with its header: another's are the person's own", async () => {
  const caller = { login: 'brillout', name: 'Rom', id: 1005638, owner: false, owners: ['suleimansh'] }
  const told = async (facts: { github?: { account: string } }): Promise<string[]> => {
    const ctx = fakeSession({ facts, options: { caller } })
    await inSession().beforeAgent!(ctx)
    return ctx.context.map(part => part.text)
  }
  const [humans, header, ...more] = await told({ github: { account: 'brillout-agent' } })
  assert.match(humans!, /`Co-authored-by: Rom </)
  assert.match(header!, /`github header`/)
  assert.deepEqual(more, [])
  assert.deepEqual(await told({}), [])
})

test("the pull request read back goes in the session's facts; with nothing read, they stay as they are", async () => {
  const ctx = fakeSession({ project: SHOP, facts: { 'git-branches': { branch: 'agent-fix-it' } } })
  await inSession({ requestOfBranch: async () => PR_12 }).afterAgent!(ctx)
  assert.deepEqual(ctx.facts.github, { pr: PR_12 })
  const none = fakeSession({ project: SHOP })
  await inSession({ requestOfBranch: async () => PR_12 }).afterAgent!(none)
  assert.deepEqual(none.facts, {})
})

test('a session whose pull request goes into something that is no branch name is refused before it starts', () => {
  const refuse = inSession().refuse!
  assert.equal(refuse({ github: { prBase: '--upload-pack=x' } }), 'not a branch name: --upload-pack=x')
  assert.equal(refuse({ github: { prBase: 'develop' } }), undefined)
  assert.equal(refuse({}), undefined)
})
