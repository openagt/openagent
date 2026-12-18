import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { changeSecurity } from '@openagt/hooks'
import { accountsRoot } from '@openagt/github'
import { readReach } from './reach.js'
import { OWN_FOUND_MS, REACH_MS, githubWarnings, outsideVm, type WarningsDeps } from './warnings.js'

/** OpenAgent's accounts in this file's own config home. */
function accounts(...logins: string[]): void {
  rmSync(accountsRoot(), { recursive: true, force: true })
  for (const login of logins) {
    mkdirSync(join(accountsRoot(), login), { recursive: true })
    writeFileSync(join(accountsRoot(), login, 'hosts.yml'), '')
  }
}

const nothing: WarningsDeps = { own: async () => [], browsers: () => [], reach: async () => ({ private: [], writes: [] }), now: () => 0 }

beforeEach(() => {
  accounts()
  changeSecurity({ secureMode: true })
})
after(() => changeSecurity({ secureMode: false }))

test('nothing is looked at while Secure Mode is off', async () => {
  changeSecurity({ secureMode: false })
  accounts('ann')
  const warnings = githubWarnings({ ...nothing, own: async () => assert.fail('looked'), browsers: () => assert.fail('looked') })
  assert.deepEqual(await warnings({}), [])
})

test("the person's own accounts are critical, with how to end each; what an agent's account was given and a browser are not", async () => {
  accounts('ann', 'ann-agent', 'bare-agent')
  const warnings = githubWarnings({
    ...nothing,
    own: async () => [{ place: 'gh', login: 'ann' }, { place: 'ssh', login: 'ann' }],
    browsers: () => ['Chrome'],
    reach: async login => (login === 'ann-agent' ? { private: ['acme/app'], writes: ['vikejs/vike', 'vitejs/vite'] } : { private: [], writes: [] }),
  })
  const said = await warnings({})
  assert.deepEqual(
    said.map(({ id, critical, words }) => [id, critical === true, words]),
    [
      ['account:ann', true, "@ann is in OpenAgent, and its name doesn't end in `-agent`."],
      ['gh:ann', true, 'Agents can use @ann: `gh` is signed in on this computer.'],
      ['ssh:ann', true, 'Agents can use @ann: GitHub takes an SSH key of this computer.'],
      ['reach:ann-agent', false, '@ann-agent can read 1 private repo, and write to 2 repos of others.'],
      ['browser:Chrome', false, 'Chrome is signed in to GitHub on this computer.'],
    ],
  )
  assert.equal(said[1]!.detail, 'Run `gh auth logout --hostname github.com --user ann` in a terminal.')
  assert.deepEqual(said[3]!.list, ['acme/app (private)', 'vikejs/vike', 'vitejs/vite'])
})

test('a look is kept, and "Check again" looks now, SSH too; with a login found, the next look is a minute on', async () => {
  accounts('ann-agent')
  let now = 0
  let found = true
  const asked: boolean[] = []
  let reads = 0
  const warnings = githubWarnings({ ...nothing, now: () => now, own: async ssh => (asked.push(ssh), found ? [{ place: 'gh', login: 'ann' }] : []), reach: async () => (reads++, { private: [], writes: [] }) })
  const ids = async (again?: true) => (await warnings(again ? { again } : {})).map(warning => warning.id)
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
  accounts('ann-agent')
  const said = await githubWarnings({ ...nothing, own: async () => [{ place: 'git' }], reach: async () => Promise.reject(new Error('HTTP 401')) })({})
  assert.deepEqual(said.map(warning => warning.words), ['Agents can use your GitHub account: git keeps its login on this computer.', "GitHub didn't say what @ann-agent can access."])
})

test('what an account reaches: every private repository, and the public ones of others it may write to', async () => {
  const gh = async () => ['Ann-Agent/fork\tfalse\ttrue', 'ann-agent/notes\ttrue\ttrue', 'acme/app\ttrue\tfalse', 'vikejs/vike\tfalse\ttrue', 'acme/site\tfalse\tfalse', ''].join('\n')
  assert.deepEqual(await readReach(gh, '/', 'ann-agent'), { private: ['acme/app', 'ann-agent/notes'], writes: ['vikejs/vike'] })
})

test("on a computer whose VM is on, every page says that agents run here aren't in it, with a way to the VM", () => {
  assert.deepEqual(outsideVm({}), [])
  const [warning] = outsideVm({ vm: 'on' })
  assert.equal(warning?.critical, true)
  assert.equal(warning?.bar, "**NOT SECURE**: agents you run here don't run in the VM.")
  assert.deepEqual(warning?.fix, { label: 'Open the VM', href: 'https://openagent.build' })
  assert.deepEqual(outsideVm({ vm: 'off' }), [], 'a VM stopped is not where agents run')
  assert.deepEqual(outsideVm({ vm: 'inside' }), [], 'in the VM, agents run there')
})
