import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { AccountProviders, AccountTurn, AgentAccount, DriverEvent, DriverPromptOptions } from '@openagt/agent-driver'
import { accountsPath, addAccount, markLimited, OWN_NAME, readAccounts, shareAccount } from './accounts.js'
import { accountRotation, UsageLimitError } from './rotation.js'
import { testLogins } from './test-logins.js'

// Turns on the accounts of an agent that holds a login at each of several providers (OpenCode): another
// account takes over only where it has the session's model, and a limit is that of one provider.

const HOUR = 60 * 60_000
const NOW = Date.parse('2027-01-02T12:00:00Z')

/** A computer with its own login, and the accounts Rom and Dani; `has` says which models each has. */
async function on(has: Record<string, readonly string[]>, body: (at: { path: string; asked: string[]; turn: (opts: DriverPromptOptions, run: (account: AgentAccount, sent: DriverPromptOptions, said: string) => AccountTurn, prefer?: string) => Promise<{ text: string; events: DriverEvent[]; ran: string[] }> }) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'provider-turns-'))
  const env = { XDG_CONFIG_HOME: dir }
  const path = accountsPath('opencode', env)
  addAccount('Rom', 'rom', path)
  addAccount('Dani', 'dani', path)
  const asked: string[] = []
  const providers: AccountProviders = {
    list: async () => [],
    signedInAt: () => [],
    signIn: async () => ({ ok: false, error: '' }),
    signOut: async () => {},
    of: model => model.slice(0, model.indexOf('/')),
    hasModel: async ({ name }, model) => (asked.push(name), (has[name] ?? []).includes(model)),
  }
  try {
    await body({
      path,
      asked,
      turn: async (opts, run, prefer) => {
        const events: DriverEvent[] = []
        const ran: string[] = []
        const rotation = accountRotation(testLogins('opencode', { service: 'OpenCode', providers }), { now: () => NOW, ...(prefer !== undefined ? { prefer } : {}) })
        const { text } = await rotation.turn(env, { current: {}, text: 'go', opts, emit: event => events.push(event), stopped: () => false, continueFrom: () => {}, run: async (account, said, sent) => (ran.push(account.name), run(account, sent, said)) })
        return { text, events, ran }
      },
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const done: AccountTurn = { limited: false, turn: { text: 'Done' } }
const limited = (more: Partial<AccountTurn> = {}): AccountTurn => ({ limited: true, failure: new Error('usage limit'), agentProviderSessionId: 's1', ...more })

test("none picked, a session is on this computer's own login, and no account is asked for its models", () =>
  on({}, async ({ turn, asked }) => {
    const { ran, events } = await turn({ model: 'openai/gpt' }, () => done)
    assert.deepEqual([ran, asked], [[OWN_NAME], []])
    assert.deepEqual(events, [{ type: 'account', account: OWN_NAME }])
  }))

test('at a limit, the next account that has the same model goes on, on that model; one without it is passed over', () =>
  on({ Dani: ['openai/gpt'] }, async ({ turn, path }) => {
    const sent: DriverPromptOptions[] = []
    // The model was not picked: the turn says which it ran on.
    const { ran, events, text } = await turn({}, (account, opts) => (sent.push(opts), account.name === 'Dani' ? done : limited({ model: 'openai/gpt', resetsAt: NOW + 2 * HOUR })))
    assert.deepEqual([ran, text], [[OWN_NAME, 'Dani'], 'Done'])
    assert.deepEqual([sent[1]!.model, sent[1]!.resume], ['openai/gpt', true])
    assert.deepEqual(events.flatMap(event => (event.type === 'notice' ? [event.message] : [])), [`↻ Switched to Dani's OpenCode: ${OWN_NAME}'s hit its limit, free again in 2 h.`])
    const own = readAccounts(path)[0]!
    assert.deepEqual([own.limitedUntil, own.limits], [undefined, { openai: { limitedUntil: NOW + 2 * HOUR, limitedAt: NOW } }])
  }))

test('a limit keeps an account out for the models of its provider alone', () =>
  on({ Dani: ['openai/gpt'], Rom: ['copilot/claude'] }, async ({ turn, path }) => {
    markLimited('Rom', NOW + HOUR, NOW, path, undefined, 'openai')
    assert.deepEqual((await turn({ model: 'copilot/claude' }, () => done, 'Rom')).ran, ['Rom'])
    const other = await turn({ model: 'openai/gpt', account: 'Rom' }, () => done, 'Rom')
    assert.deepEqual(other.ran, ['Dani'])
    assert.deepEqual(other.events.flatMap(event => (event.type === 'notice' ? [event.message] : [])), ["Rom's OpenCode account is still at its limit: the session continues on Dani's."])
  }))

test('no other account has the model: the turn stops, and says so', () =>
  on({ Rom: ['copilot/claude'] }, async ({ turn }) => {
    await assert.rejects(turn({ model: 'openai/gpt' }, () => limited({ resetsAt: NOW + HOUR })), (err: unknown) => {
      assert.ok(err instanceof UsageLimitError)
      assert.equal(err.message, `The OpenCode account is at its limit: ${OWN_NAME}'s is free again in 1 h. No other account has the model openai/gpt.`)
      return true
    })
  }))

test("on a computer shared by a team, OpenCode's own login is everyone's until its owner stops sharing it", () =>
  on({}, async ({ path }) => {
    assert.equal(readAccounts(path)[0]!.shared, true)
    shareAccount(OWN_NAME, false, { login: 'ada', owner: true, first: true, owners: ['ada'] }, path)
    assert.equal(readAccounts(path)[0]!.shared, undefined)
    assert.equal(readAccounts('/nowhere/openagent-codex-accounts.json')[0]!.shared, undefined)
  }))
