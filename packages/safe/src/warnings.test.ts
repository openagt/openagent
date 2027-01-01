import '../../../scripts/only-by-test-node.mjs'
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import type { GitAccounts } from '@openagt/git/plugin'
import { changeSafety } from './safety.js'
import { readReach } from './reach.js'
import { OWN_FOUND_MS, REACH_MS, githubWarnings, outsideVm, type WarningsDeps } from './warnings.js'

/** What the modules give: OpenAgent's accounts, as `logins` says them in these tests. */
const accounts = {} as GitAccounts

/** OpenAgent's GitHub logins, as the modules say them. */
const with_ = (...logins: string[]): Pick<WarningsDeps, 'logins'> => ({ logins: async given => (assert.equal(given, accounts), logins) })

const nothing: WarningsDeps = { logins: async () => [], own: async () => [], browsers: () => [], reach: async () => [], now: () => 0 }

beforeEach(() => changeSafety({ safeMode: true }))
after(() => changeSafety({ safeMode: false }))

test('with Safe Mode off, nothing is looked at for the red bar, and all of it for Settings › Safe', async () => {
  changeSafety({ safeMode: false })
  const looked = githubWarnings({ ...nothing, ...with_('ann-agent'), own: async () => [{ place: 'gh', login: 'ann' }], browsers: () => ['Chrome'] })
  assert.deepEqual((await looked({ page: true }, accounts)).map(warning => warning.id), ['gh:ann', 'browser:Chrome'])
  assert.deepEqual(await looked({}, accounts), [], 'nor is what was found for Settings › Safe said')
  const warnings = githubWarnings({ ...nothing, ...with_('ann'), own: async () => assert.fail('looked'), browsers: () => assert.fail('looked') })
  assert.deepEqual(await warnings({}, accounts), [])
})

test("the person's own accounts are critical, with how to end each, and so is an account of OpenAgent's not named for agents; what an agent's account was given and a browser are not", async () => {
  const warnings = githubWarnings({
    ...nothing,
    ...with_('ann', 'ann-agent', 'bare-agent'),
    own: async () => [{ place: 'gh', login: 'ann' }, { place: 'ssh', login: 'ann' }, { place: 'gh', login: 'Ann-Agent' }],
    browsers: () => ['Chrome'],
    reach: async login =>
      login === 'ann-agent'
        ? [
            { name: 'acme/app', private: true, writes: false, own: false },
            { name: 'acme/tools', private: true, writes: true, own: false },
            { name: 'ann-agent/notes', private: true, writes: true, own: true },
            { name: 'vikejs/vike', private: false, writes: true, own: false },
          ]
        : [],
  })
  const said = await warnings({}, accounts)
  assert.deepEqual(
    said.map(({ id, critical, words }) => [id, critical === true, words]),
    [
      ['account:ann', true, "Agents use @ann, which may be your own account: its name doesn't end in `-agent`."],
      ['gh:ann', true, 'Agents can use @ann: `gh` is signed in on this computer.'],
      ['ssh:ann', true, 'Agents can use @ann: GitHub accepts an SSH key on this computer.'],
      ['reach:ann-agent', false, '@ann-agent can read 3 private repos, and write to 2 repos of others.'],
      ['browser:Chrome', false, 'Chrome is signed in to GitHub on this computer.'],
    ],
    "the gh login that is their agents' own account is none of the person's; theirs is said, though OpenAgent has it too",
  )
  assert.equal(said[1]!.detail, 'Run `gh auth logout` in a terminal.')
  assert.deepEqual(
    said[3]!.list?.map(repo => [repo.name, repo.private, repo.writes]),
    [
      ['acme/app', true, false],
      ['acme/tools', true, true],
      ['ann-agent/notes', true, true],
      ['vikejs/vike', false, true],
    ],
    'each with its visibility and its access',
  )
  assert.deepEqual(said[0]!.fix, { label: 'Open accounts', settings: 'accounts' })
})

test('a look is kept, and "Check again" looks now, SSH too; with a login found, the next look is a minute on', async () => {
  let now = 0
  let found = true
  const asked: boolean[] = []
  let reads = 0
  const warnings = githubWarnings({ ...nothing, ...with_('ann-agent'), now: () => now, own: async ssh => (asked.push(ssh), found ? [{ place: 'gh', login: 'ann' }] : []), reach: async () => (reads++, []) })
  const ids = async (again?: true) => (await warnings(again ? { again } : {}, accounts)).map(warning => warning.id)
  assert.deepEqual(await ids(), ['gh:ann'])
  assert.deepEqual(await ids(), ['gh:ann'])
  assert.deepEqual(asked, [false], 'kept')
  found = false
  now = OWN_FOUND_MS + 1
  await ids()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(await ids(), [], 'gone soon after it was ended')
  found = true
  assert.deepEqual(await ids(true), ['gh:ann'])
  assert.deepEqual(asked, [false, false, true])
  assert.equal(reads, 2, 'and what an account reaches is read again too')
  now += REACH_MS + 1
  await ids()
  assert.equal(reads, 3)
})

test('an account GitHub does not answer for is said, and takes no other warning away', async () => {
  const said = await githubWarnings({ ...nothing, ...with_('ann-agent'), own: async () => [{ place: 'git' }], reach: async () => Promise.reject(new Error('HTTP 401')) })({}, accounts)
  assert.deepEqual(said.map(warning => warning.words), ['Agents can use your GitHub account: git keeps its login on this computer.', 'Could not read from GitHub what @ann-agent can access.'])
})

test('what an account reaches: every private repository, then the public ones of others it may write to, each with its access', async () => {
  const asked: Record<string, string>[] = []
  const gh = async (_args: string[], env: Record<string, string>) => (asked.push(env), ['Ann-Agent/fork\tfalse\ttrue', 'ann-agent/notes\ttrue\ttrue', 'acme/app\ttrue\tfalse', 'vikejs/vike\tfalse\ttrue', 'acme/site\tfalse\tfalse', ''].join('\n'))
  assert.deepEqual(await readReach({ GH_CONFIG_DIR: '/accounts/ann-agent' }, 'ann-agent', gh), [
    { name: 'acme/app', private: true, writes: false, own: false },
    { name: 'ann-agent/notes', private: true, writes: true, own: true },
    { name: 'vikejs/vike', private: false, writes: true, own: false },
  ])
  assert.deepEqual(asked, [{ GH_CONFIG_DIR: '/accounts/ann-agent' }], 'gh works as the account, as a session of it does')
})

test("on a computer whose VM is on, every page says that agents run here aren't in it, with a way to the VM", () => {
  assert.deepEqual(outsideVm({}), [])
  const [warning] = outsideVm({ vm: 'on' })
  assert.equal(warning?.critical, true)
  assert.equal(warning?.bar, '**NOT SAFE**: agents you start in this OpenAgent run outside the VM.')
  assert.deepEqual(warning?.fix, { label: 'Open the VM', href: 'http://127.42.0.0:4200' })
  assert.deepEqual(outsideVm({ vm: 'off' }), [], 'a VM stopped is not where agents run')
  assert.deepEqual(outsideVm({ vm: 'inside' }), [], 'in the VM, agents run there')
})

test("once `gh` is signed out of a login here, its warning goes at once, with no new look; the others stay", async () => {
  let looks = 0
  const warnings = githubWarnings({ ...nothing, own: async () => (looks++, [{ place: 'gh', login: 'ann' }, { place: 'gh', login: 'ann-work' }, { place: 'ssh', login: 'ann' }]) })
  assert.deepEqual((await warnings({}, accounts)).map(warning => warning.id), ['gh:ann', 'gh:ann-work', 'ssh:ann'])
  warnings.signedOut('Ann')
  assert.deepEqual((await warnings({}, accounts)).map(warning => warning.id), ['gh:ann-work', 'ssh:ann'])
  assert.equal(looks, 1)
})
