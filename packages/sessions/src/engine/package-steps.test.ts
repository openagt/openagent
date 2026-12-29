import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { worktreePath } from '@openagt/git-branches'
import { nodeGitRunner } from '@openagt/git'
import type { ProjectRef } from '@openagt/plugins'
import type { RunOptions } from '../run-options.js'
import { fakeRun } from '../testing.js'
import { makePlace, readRequestBack, reclaimCheckout, takeAccount, tellCopies, tellHeader, tellHumans } from './package-steps.js'

// What the packages under sessions answer, put on the session's context for the steps after them.

const SHOP: ProjectRef = { id: 'shop', name: 'shop', dir: '/projects/shop' }
const PR_12 = { number: 12, url: 'https://github.com/me/shop/pull/12' }

test('the account a session works as: its environment gets what the account needs, and its facts its login, beside what they had', async () => {
  const ctx = fakeRun({ project: SHOP, env: { LANG: 'C' }, facts: { github: { pr: PR_12 } } })
  await takeAccount(ctx, { onGithub: async () => true, workAs: async () => ({ login: 'octo', env: { GH_TOKEN: 'token' } }) })
  assert.deepEqual(ctx.env, { LANG: 'C', GH_TOKEN: 'token' })
  assert.deepEqual(ctx.facts.github, { pr: PR_12, account: 'octo' })

  const elsewhere = fakeRun({ project: SHOP })
  await takeAccount(elsewhere, { onGithub: async () => false })
  assert.deepEqual([elsewhere.env, elsewhere.facts], [{}, {}])
})

test("only a session that works as an account of OpenAgent's is told to name the humans in its commits, and to open what it posts with its header: another's are the person's own", async () => {
  const caller = { login: 'brillout', name: 'Rom', id: 1005638, owner: false, owners: ['suleimansh'] }
  const told = async (facts: { github?: { account: string } }): Promise<string[]> => {
    const ctx = fakeRun({ facts, options: { caller } })
    await tellHumans(ctx)
    tellHeader(ctx)
    return ctx.context.map(part => part.text)
  }
  const [humans, header, ...more] = await told({ github: { account: 'brillout-agent' } })
  assert.match(humans!, /`Co-authored-by: Rom </)
  assert.match(header!, /`github header`/)
  assert.deepEqual(more, [])
  assert.deepEqual(await told({}), [])
})

test('the agent is told where the copies made for this start are: in a project, or when a resume made them; with none made, nothing', () => {
  const copies = (made: { name: string; from: string }[]) => ({ 'git-branches': { copies: { folder: '/sessions/s1', branch: 'agent-s1', made } } })
  const lib = [{ name: 'lib', from: '/repos/lib' }]
  const told = (given: Parameters<typeof fakeRun>[0]): number => {
    const ctx = fakeRun(given)
    tellCopies(ctx)
    return ctx.context.length
  }
  assert.equal(told({ project: SHOP, facts: copies(lib) }), 1)
  assert.equal(told({ resume: { text: 'go on' }, facts: copies(lib) }), 1)
  assert.equal(told({ facts: copies(lib) }), 0, 'a session with no project starts in the folder that holds them')
  assert.equal(told({ project: SHOP, facts: copies([]) }), 0)
  assert.equal(told({ project: SHOP }), 0)
})

test("the pull request read back goes in the session's facts; with nothing read, they stay as they are", async () => {
  const ctx = fakeRun({ project: SHOP, facts: { 'git-branches': { branch: 'agent-fix-it' } } })
  await readRequestBack(ctx, undefined, { requestOfBranch: async () => PR_12 })
  assert.deepEqual(ctx.facts.github, { pr: PR_12 })
  const none = fakeRun({ project: SHOP })
  await readRequestBack(none, undefined, { requestOfBranch: async () => PR_12 })
  assert.deepEqual(none.facts, {})
})

test('where a session works is on its context as soon as it is made, with its scratch folder as TMPDIR; one whose copies of repos then fail still has its checkout reclaimed', async () => {
  const git = nodeGitRunner()
  const home = await realpath(await mkdtemp(join(tmpdir(), 'package-steps-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = home
  try {
    const dir = join(home, 'shop')
    await git(['init', '-q', '-b', 'main', dir], home)
    await git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'first'], dir)
    const project: ProjectRef = { id: 'shop', name: 'shop', dir }
    const main = (await git(['rev-parse', 'main'], dir)).trim()

    const ctx = fakeRun({ id: 'run1', project })
    await makePlace(ctx, git)
    assert.equal(ctx.workspace, worktreePath(dir, 'run1'))
    assert.equal(ctx.env['TMPDIR'], join(home, 'openagent-sessions', 'run1', 'tmp'))
    assert.deepEqual(ctx.facts['git-branches'], { branch: 'agent-run1', baseCommit: main })
    // Resumed, it goes on from what its record has: the commit its own work begins at stays.
    const resumed = fakeRun({ id: 'run1', project, resume: { text: 'more' }, facts: { 'git-branches': { branch: 'agent-run1', baseCommit: main } } })
    await makePlace(resumed, git)
    assert.deepEqual([resumed.workspace, resumed.facts['git-branches']], [ctx.workspace, { branch: 'agent-run1', baseCommit: main }])

    const failing = fakeRun({ id: 'run2', project, facts: { projects: { beside: [join(home, 'gone')] } } })
    await assert.rejects(makePlace(failing, git), /gone is not a git repository/)
    assert.equal(failing.workspace, worktreePath(dir, 'run2'))
    failing.outcome = { status: 'failed', error: 'make the checkout: no' }
    await reclaimCheckout(failing, git)
    assert.deepEqual(failing.facts['git-branches']?.reclaimed, { reclaimed: false, reason: 'next-message' })

    // In the project's own folder, which its agent is told: no branch is its own.
    const options: RunOptions = { 'git-branches': { worksIn: 'folder' } }
    const inFolder = fakeRun({ id: 'run3', project, options })
    await makePlace(inFolder, git)
    assert.deepEqual([inFolder.workspace, inFolder.facts['git-branches'], inFolder.context.length], [dir, undefined, 1])
    inFolder.outcome = { status: 'waiting', question: 'Ship it?' }
    await reclaimCheckout(inFolder, git)
    assert.deepEqual(inFolder.facts['git-branches'], { reclaimed: { reclaimed: false, reason: 'waiting' } })
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await rm(home, { recursive: true, force: true })
  }
})
