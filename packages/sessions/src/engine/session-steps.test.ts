import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { FakeDriver, type Driver } from '@openagt/agent-driver'
import { findSession } from '../record-store.js'
import type { Leg } from './leg.js'
import { stepsOf } from './steps.js'
import { runSession } from './session.js'
import { BACKGROUND_WAITS } from './agent-provider-session.js'
import { removeRepo, testRepo } from './test-repo.js'
import { NOW, fakeAccounts, testSession } from './session-test-support.js'


// A session is one list of steps (`steps.ts`): what prepares it, the agent's turns, and what finishes it
// whatever its end.

/** An agent that must never start: the session ends before its turns. */
const unstarted = (started: { yes: boolean }): Driver => ({ id: 'fake', start: async opts => ((started.yes = true), new FakeDriver({ turns: [{ text: 'Done.' }] }).start(opts)) })

test("a session's steps, in their order: its copy, the agent's turns, then the record and the reclaim; a plugin's functions run where their names say", () => {
  const module = { name: 'a-plugin', plugin: { scope: 'computer', label: 'A plugin' }, sessions: { end() {}, afterAgent() {}, beforeAgent() {}, beforeFolder() {}, afterFolder() {}, start() {} } } as const
  const { work, finish } = stepsOf({ here: { standIns: {} } } as Leg, [{ module, package: '@me/a-plugin' }, { module: { name: 'does-nothing' } }])
  assert.deepEqual(work.map(step => step.name), [
    "run A plugin's part as the session starts",
    "work in the session's environment",
    "run A plugin's part before its folder is made",
    "make the session's folder",
    "run A plugin's part once its folder is made",
    "run A plugin's part before the agent starts",
    'run the agent',
  ])
  assert.deepEqual(finish.map(step => step.name), ["run A plugin's part after the agent", 'save the record', "clean up the session's folder", 'record the branch gone', "run A plugin's part at the end of the session"])
  assert.equal(finish.at(-1)?.plugin, '@me/a-plugin', "what it tells the agent is said to be its plugin's")
})

test("a session works as its account from its first step: its agent is handed the account's environment, this process works in it until the leg ends, and the record names the account", async () => {
  const repo = await testRepo()
  const before = process.env['GH_TOKEN']
  process.env['GH_TOKEN'] = 'the-person-s-own'
  try {
    const accounts = fakeAccounts({ 'octo-one': { GH_TOKEN: 'tok-one' }, 'octo-two': { GH_TOKEN: 'tok-two' } })
    const seen: Array<{ handed?: string; here?: string }> = []
    const driver: Driver = {
      id: 'fake',
      start: async opts => {
        seen.push({ ...(opts.env?.['GH_TOKEN'] !== undefined ? { handed: opts.env['GH_TOKEN'] } : {}), ...(process.env['GH_TOKEN'] !== undefined ? { here: process.env['GH_TOKEN'] } : {}) })
        return new FakeDriver({ turns: [{ text: 'Done.' }], agentProviderSessionId: 's-1' }).start(opts)
      },
    }
    const picked = await runSession(repo, { prompt: 'fix it', gitAccount: 'octo-two', driver, now: () => NOW, ...testSession({ accounts }) })
    assert.equal(picked.status, 'done')
    assert.equal((await findSession(repo, picked.id))?.caller?.['gitAccount'], 'octo-two')
    const unpicked = await runSession(repo, { prompt: 'fix it again', driver, now: () => new Date(NOW.getTime() + 60_000), ...testSession({ accounts }) })
    assert.equal((await findSession(repo, unpicked.id))?.caller?.['gitAccount'], 'octo-one', 'none picked: the account sessions use, by its login')
    assert.deepEqual(seen, [{ handed: 'tok-two', here: 'tok-two' }, { handed: 'tok-one', here: 'tok-one' }])
    assert.deepEqual(accounts.workedAs, ['octo-two', 'octo-one'])
    assert.equal(process.env['GH_TOKEN'], 'the-person-s-own', "the leg over, this process's environment is what it was")
  } finally {
    if (before === undefined) delete process.env['GH_TOKEN']
    else process.env['GH_TOKEN'] = before
    await removeRepo(repo)
  }
})

test("a session's agent is told, in its framing, to give every wait it leaves in the background a time limit: one with none kept its session running after its turn", async () => {
  const repo = await testRepo()
  try {
    const framed: (string | undefined)[] = []
    const driver: Driver = { id: 'fake', start: async opts => ((framed.push(opts.system), new FakeDriver({ turns: [{ text: 'Done.' }], agentProviderSessionId: 's-1' }).start(opts))) }
    const session = await runSession(repo, { prompt: 'fix it', driver, now: () => NOW, ...testSession() })
    assert.equal(session.status, 'done')
    assert.deepEqual(framed, [BACKGROUND_WAITS])
    assert.match(BACKGROUND_WAITS, /^Give every wait you leave in the background a time limit, so it ends by itself: `timeout 20m <command>`/)
  } finally {
    await removeRepo(repo)
  }
})

test('a session whose account cannot be worked as is recorded failed at its first step, saying which account, and nothing of it is made', async () => {
  const repo = await testRepo()
  try {
    const started = { yes: false }
    const outcome = await runSession(repo, { prompt: 'fix it', gitAccount: 'stranger', driver: unstarted(started), now: () => NOW, ...testSession({ accounts: fakeAccounts({ 'octo-one': {} }) }) })
    assert.equal(outcome.status, 'failed')
    assert.match(outcome.detail ?? '', /^run git-host's part as the session starts: OpenAgent has no account stranger$/)
    assert.deepEqual(outcome.copy, { reclaimed: false, reason: 'no copy' })
    assert.equal(started.yes, false)
    assert.equal((await findSession(repo, outcome.id))?.status, 'failed')
  } finally {
    await removeRepo(repo)
  }
})
