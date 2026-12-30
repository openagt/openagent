import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { MODELS_FRESH_MS, agentModels, firstAccountOf, keptModels, modelsAccountOf, modelsOf } from './models.js'
import { OWN_NAME, accountsPath, addAccount, shareAccount } from './accounts/accounts.js'
import { testLogins } from './accounts/test-logins.js'
import type { TeamCaller } from '@openagt/team'
import type { DriverModel, RunAgent } from '@openagt/agent-driver'

/** An agent's question that answers each ask with the next of `answers`, counting the asks. */
function asking(...answers: Array<DriverModel[] | Error>) {
  const counted = {
    asks: 0,
    ask: async () => {
      const answer = answers[Math.min(counted.asks++, answers.length - 1)]!
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  return counted
}

/** A coding agent whose driver lists `models`; none: one that cannot list them. */
function agent(models?: () => Promise<DriverModel[]>): RunAgent {
  return { id: 'codex', label: 'Codex', ready: async () => ({ problems: [], warnings: [] }), driver: () => (models ? { listModels: models } : {}) as never }
}

test('an agent is asked once, and its answer is kept', async () => {
  const claude = asking([{ id: 'opus', name: 'Opus 5.5' }])
  const models = keptModels(claude.ask)
  const [first, second] = await Promise.all([models.read(), models.read()])
  assert.deepEqual(first, [{ id: 'opus', name: 'Opus 5.5' }])
  assert.deepEqual(await models.read(), second)
  assert.equal(claude.asks, 1)
})

test('an agent that could not say is asked again at the next read', async () => {
  const codex = asking(new Error('`codex` could not start: ENOENT'), [{ id: 'gpt-5.6-terra', name: 'GPT-5.6-Terra' }])
  const models = keptModels(codex.ask)
  await assert.rejects(models.read(), /could not start/)
  assert.deepEqual(await models.read(), [{ id: 'gpt-5.6-terra', name: 'GPT-5.6-Terra' }])
  assert.equal(codex.asks, 2)
})

test('an old answer still answers at once, and the agent is asked again behind it: a model that came out shows at the next read (#3202)', async () => {
  const old = [{ id: 'opus', name: 'Opus 5.5' }]
  const latest = [{ id: 'opus', name: 'Opus 5.6' }]
  const claude = asking(old, new Error('it said no'), latest)
  let now = 0
  const models = keptModels(claude.ask, undefined, () => now)
  assert.deepEqual(await models.read(), old)
  now += MODELS_FRESH_MS - 1
  assert.deepEqual(await models.read(), old)
  assert.equal(claude.asks, 1, 'not asked again while its answer is fresh')
  now += 1
  assert.deepEqual(await Promise.all([models.read(), models.read()]), [old, old])
  assert.equal(claude.asks, 2, 'asked again once, whoever reads meanwhile')
  assert.deepEqual(await models.read(), old, 'one that could not say leaves the answer known')
  assert.equal(claude.asks, 2)
  now += MODELS_FRESH_MS
  assert.deepEqual(await models.read(), old)
  assert.deepEqual(await models.read(), latest)
  assert.equal(claude.asks, 3)
})

test('an agent is asked again once its runs take another account first: each account lists what it may use', async () => {
  const claude = asking([{ id: 'opus', name: 'Opus' }], [{ id: 'opus', name: 'Opus 5.5' }])
  let first = 'This computer'
  const models = keptModels(claude.ask, () => first)
  assert.deepEqual(await models.read(), [{ id: 'opus', name: 'Opus' }])
  assert.deepEqual(await models.read(), [{ id: 'opus', name: 'Opus' }])
  first = 'Suleiman'
  assert.deepEqual(await models.read(), [{ id: 'opus', name: 'Opus 5.5' }])
  assert.equal(claude.asks, 2)
})

test('a fresh read asks again: a new version can offer other models', async () => {
  const codex = asking([{ id: 'gpt-5.6-terra', name: 'GPT-5.6-Terra' }], [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }])
  const models = keptModels(codex.ask)
  await models.read()
  assert.deepEqual(await models.read({ fresh: true }), [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }])
  assert.equal(codex.asks, 2)
})

test('what an agent says it offers names why it could not say, and marks a program that is missing by the code its error carries', async () => {
  assert.deepEqual(await modelsOf(agent(async () => [{ id: 'opus', name: 'Opus' }])), { models: [{ id: 'opus', name: 'Opus' }] })
  assert.deepEqual(await modelsOf(agent(async () => Promise.reject(new Error('it said no')))), { models: [], error: 'it said no' })
  const missing = Object.assign(new Error('`codex` could not start: spawn codex ENOENT'), { code: 'ENOENT' })
  assert.deepEqual(await modelsOf(agent(async () => Promise.reject(missing))), { models: [], error: missing.message, missing: true })
  const unrunnable = Object.assign(new Error('`claude` could not start: spawn claude EACCES'), { code: 'EACCES' })
  assert.deepEqual(await modelsOf(agent(async () => Promise.reject(unrunnable))), { models: [], error: unrunnable.message, missing: true })
  assert.deepEqual(await modelsOf(agent()), { models: [], error: 'this agent cannot list its models' })
})

test('what an agent offers carries the models its program ships with, where it can say', async () => {
  const luna = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }, { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' }]
  const bundled = [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...luna]
  const shipping = (shipped: () => Promise<DriverModel[]>) => ({ ...agent(async () => luna), shippedModels: shipped })
  assert.deepEqual(await modelsOf(shipping(async () => bundled)), { models: luna, shipped: bundled })
  // A bundled list that cannot be read says nothing of it.
  assert.deepEqual(await modelsOf(shipping(async () => Promise.reject(new Error('no --bundled here')))), { models: luna })
  // An agent that could not list its models says why, whatever it ships with.
  assert.deepEqual(await modelsOf({ ...agent(async () => Promise.reject(new Error('it said no'))), shippedModels: async () => bundled }), { models: [], error: 'it said no' })
})

test('the account the models are asked on says who it is at the agent\'s service: its email and plan, where the agent says', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'models-account-'))
  try {
    const env = { XDG_CONFIG_HOME: dir }
    addAccount('Rom', 'codex-pro', accountsPath('codex', env))
    const codex = testLogins('codex', { whoIs: async account => (account.name === 'Rom' ? { email: 'rom@example.com', plan: 'pro' } : {}) })
    assert.deepEqual(await modelsAccountOf(codex, { several: true, account: 'Rom' }, env), { name: 'Rom', email: 'rom@example.com', plan: 'pro' })
    // Who it is that cannot be read leaves its name alone.
    assert.deepEqual(await modelsAccountOf({ ...codex, whoIs: async () => Promise.reject(new Error('no login')) }, { several: true, account: 'Rom' }, env), { name: 'Rom' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("the account a session takes first is read from its agent's list, the one it starts on where one is picked", () => {
  const dir = mkdtempSync(join(tmpdir(), 'models-first-'))
  try {
    const env = { XDG_CONFIG_HOME: dir }
    const [claude, codex] = [testLogins('claude'), testLogins('codex')]
    assert.equal(firstAccountOf(claude, { several: true }, env)?.name, OWN_NAME)
    addAccount('Dani', 'codex-dani', accountsPath('codex', env))
    assert.equal(firstAccountOf(codex, { several: true }, env)?.name, OWN_NAME)
    assert.equal(firstAccountOf(codex, { several: true, account: 'Dani' }, env)?.name, 'Dani')
    assert.equal(firstAccountOf(claude, { several: true }, env)?.name, OWN_NAME, "not the other list's")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("on a team, the account a caller's sessions take first is the one they picked, else their own, not the machine's first (#2523)", () => {
  const dir = mkdtempSync(join(tmpdir(), 'models-team-'))
  try {
    const env = { XDG_CONFIG_HOME: dir }
    const path = accountsPath('codex', env)
    const codex = testLogins('codex')
    const SULEIMAN: TeamCaller = { login: 'suleimansh', owner: true, first: true, owners: ['suleimansh'] }
    const ROM: TeamCaller = { login: 'brillout', owner: false, owners: ['suleimansh'] }
    addAccount('Suleiman', 'codex-free', path)
    addAccount('Rom', 'codex-pro', path, new Date(), undefined, 'brillout')
    shareAccount('Rom', true, ROM, path)
    assert.equal(firstAccountOf(codex, { several: true }, env)?.name, OWN_NAME, 'the machine’s order, with nobody calling')
    assert.equal(firstAccountOf(codex, { several: true, caller: ROM }, env)?.name, 'Rom')
    assert.equal(firstAccountOf(codex, { several: true, caller: SULEIMAN, account: 'Rom' }, env)?.name, 'Rom')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("each account's models are kept apart: a caller on another account reads its own, and back again asks nobody", async () => {
  const free = [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }]
  const pro = [{ id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' }, ...free]
  const ROM: TeamCaller = { login: 'brillout', owner: false, owners: ['suleimansh'] }
  const asked: string[] = []
  const models = keptModels(
    async ({ caller }) => {
      asked.push(caller?.login ?? 'nobody')
      return caller ? pro : free
    },
    ({ caller }) => (caller ? 'Rom' : 'Suleiman'),
  )
  assert.deepEqual(await models.read(), free)
  assert.deepEqual(await models.read({ caller: ROM }), pro)
  assert.deepEqual(await models.read(), free)
  assert.deepEqual(await models.read({ caller: ROM }), pro)
  assert.deepEqual(asked, ['nobody', 'brillout'])
  // A fresh read forgets every account's answer.
  await models.read({ fresh: true })
  assert.deepEqual(await models.read({ caller: ROM }), pro)
  assert.deepEqual(asked, ['nobody', 'brillout', 'nobody', 'brillout'])
})

test("an agent's models are asked of its driver, on a rotation that starts on the account a session takes first; an answer is kept for each account, and what its program ships with once for all", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'models-asked-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = dir
  try {
    addAccount('Dani', 'codex-dani', accountsPath('codex'))
    const asked: (string | undefined)[] = []
    let shipped = 0
    const codex: RunAgent = {
      ...agent(),
      accounts: testLogins('codex'),
      driver: ({ env, accounts }) => ({ listModels: async () => (asked.push(accounts?.first(env)?.name), [{ id: 'gpt-6-luna', name: 'GPT-6-Luna' }]) }) as never,
      shippedModels: async () => (shipped++, []),
    }
    await agentModels(codex)
    await modelsOf(codex)
    await modelsOf(codex, { several: true, account: 'Dani' })
    await agentModels(codex, { several: true, account: 'Dani' })
    assert.deepEqual(asked, [OWN_NAME, 'Dani'])
    assert.equal(shipped, 1)
    await agentModels(codex, { fresh: true })
    assert.deepEqual(asked, [OWN_NAME, 'Dani', OWN_NAME])
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    rmSync(dir, { recursive: true, force: true })
  }
})
