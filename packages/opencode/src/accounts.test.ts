import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { AgentAccount, SignInSaid } from '@openagt/agent-driver'
import { accountEnv, accountFile, accountFolder } from './account-files.js'
import { opencodeAgent } from './agent.js'
import { OPENCODE } from './acp-agent.js'
import { bringConversation } from './conversation.js'
import { opencodeLogins } from './logins.js'
import type { Ask, OnServer } from './server.js'

// OpenCode's accounts, on files as OpenCode 2.7.0 lays them out and a scripted server of it.

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (path: string) => { exec(sql: string): void; prepare(sql: string): { run(...values: unknown[]): void }; close(): void } }

const OWN: AgentAccount = { name: 'This computer' }
const ROM: AgentAccount = { name: 'Rom', login: 'opencode-rom' }

async function inHome(body: (env: NodeJS.ProcessEnv) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'opencode-accounts-'))
  try {
    await body({ HOME: dir })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

interface Kept {
  logins?: { at: string; value: object; active?: boolean; label?: string }[]
  conversations?: { id: string; at: number; parent?: string }[]
}

/** An account's file, with what OpenCode keeps in it. */
async function keep(account: AgentAccount, env: NodeJS.ProcessEnv, { logins = [], conversations = [] }: Kept): Promise<void> {
  const file = accountFile(account, env)
  await mkdir(dirname(file), { recursive: true })
  const database = new DatabaseSync(file)
  database.exec('CREATE TABLE IF NOT EXISTS credential (id TEXT, integration_id TEXT, label TEXT, value TEXT, active INTEGER, time_created INTEGER); CREATE TABLE IF NOT EXISTS session_v2 (id TEXT, parent_id TEXT, directory TEXT, time_updated INTEGER)')
  for (const [n, { at, value, active = true, label = at }] of logins.entries()) database.prepare('INSERT INTO credential VALUES (?, ?, ?, ?, ?, ?)').run(`cred_${n}`, at, label, JSON.stringify(value), active ? 1 : 0, n)
  for (const { id, at, parent } of conversations) database.prepare('INSERT INTO session_v2 VALUES (?, ?, ?, ?)').run(id, parent ?? null, '/ws', at)
  database.close()
}

const jwt = (claims: object): string => `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`

/** A server that answers as `answer` says, and what it was asked, each with the file it is on. */
function scripted(answer: (method: string, path: string, body?: object) => unknown): { server: OnServer; asked: { file: string | undefined; call: string; body?: object }[] } {
  const asked: { file: string | undefined; call: string; body?: object }[] = []
  const server: OnServer = (env, use) =>
    use((async (method, path, body) => {
      asked.push({ file: env['OPENCODE_DB'], call: `${method} ${path}`, ...(body !== undefined ? { body } : {}) })
      return answer(method, path, body)
    }) as Ask)
  return { server, asked }
}

test("the person's own account is OpenCode's own file; an added one has a file of its own, and nothing else moves with it", async () => {
  const env = { HOME: '/home/ada', XDG_DATA_HOME: '/data' }
  assert.deepEqual([accountFile(OWN, env), accountEnv(OWN, env)], ['/data/opencode/opencode.db', env])
  assert.deepEqual(accountEnv(ROM, env), { ...env, OPENCODE_DB: '/home/ada/.local/state/agent-driver/opencode-accounts/opencode-rom/opencode.db' })
  assert.throws(() => accountFolder({ name: 'Rom', login: '../..' }, env), /not an added OpenCode account/)
})

test('an account says each login it has and whose, never the login; an API key is said as one', () =>
  inHome(async env => {
    const access = jwt({ 'https://api.openai.com/profile': { email: 'rom@example.com' }, 'https://api.openai.com/auth': { chatgpt_plan_type: 'plus' } })
    await keep(ROM, env, {
      logins: [
        { at: 'openai', value: { type: 'oauth', access, refresh: 'secret' } },
        { at: 'github-copilot', value: { type: 'oauth', access: 'gho_secret' } },
        { at: 'openrouter', label: 'Old', value: { type: 'key', key: 'secret-old' }, active: false },
        { at: 'openrouter', label: 'OpenRouter', value: { type: 'key', key: 'secret' } },
      ],
    })
    const who = await opencodeLogins().whoIs(ROM, env)
    assert.deepEqual(who, {
      logins: [
        { provider: 'openai', name: 'ChatGPT', email: 'rom@example.com', plan: 'plus' },
        { provider: 'github-copilot', name: 'GitHub Copilot' },
        { provider: 'openrouter', name: 'OpenRouter', key: true },
      ],
    })
    assert.ok(!JSON.stringify(who).includes('secret'))
    assert.deepEqual(await opencodeLogins().whoIs(OWN, env), {}, 'with no file, it has no login')
    assert.equal(opencodeLogins().ownLoginThere(env), true, 'the free models need none')
  }))

test("a removed account's logins leave no trace; its conversations stay where it has some, for the account that goes on with them", () =>
  inHome(async env => {
    const logins = opencodeLogins()
    await keep(ROM, env, { logins: [{ at: 'openrouter', value: { type: 'key', key: 'sk-secret' } }], conversations: [{ id: 'ses_1', at: 1 }] })
    await logins.forget(ROM, env)
    assert.ok(!(await readFile(accountFile(ROM, env))).includes('sk-secret'))
    const dani: AgentAccount = { name: 'Dani', login: 'opencode-dani' }
    await keep(dani, env, { logins: [{ at: 'openrouter', value: { type: 'key', key: 'sk-secret' } }] })
    await logins.forget(dani, env)
    assert.equal(existsSync(accountFolder(dani, env)), false)
  }))

const copies = (_method: string, path: string): unknown => (path.endsWith('/export') ? { info: { id: path.split('/').at(-2) }, messages: [] } : undefined)

test('a conversation is brought from the account that had it last, with its subagents and in its folder, in place of an older copy', () =>
  inHome(async env => {
    await keep(OWN, env, { conversations: [{ id: 'ses_1', at: 5 }] })
    await keep(ROM, env, { conversations: [{ id: 'ses_1', at: 9 }, { id: 'ses_2', at: 8, parent: 'ses_1' }] })
    const { server, asked } = scripted(copies)
    await bringConversation('ses_1', OWN, env, server)
    const rom = accountFile(ROM, env)
    const location = { directory: '/ws' }
    assert.deepEqual(asked, [
      { file: rom, call: 'GET /api/experimental/session/ses_1/export' },
      { file: rom, call: 'GET /api/experimental/session/ses_2/export' },
      { file: undefined, call: 'DELETE /api/session/ses_1' },
      { file: undefined, call: 'POST /api/experimental/session/import', body: { info: { id: 'ses_1' }, messages: [], location } },
      { file: undefined, call: 'POST /api/experimental/session/import', body: { info: { id: 'ses_2' }, messages: [], location } },
    ])
    // On the account it was on last, or known to none, there is nothing to bring.
    await bringConversation('ses_1', ROM, env, server)
    await bringConversation('ses_gone', ROM, env, server)
    assert.equal(asked.length, 5)
  }))

test('a session is gone on with in a terminal on the account that had it last', () =>
  inHome(async env => {
    const was = { ...process.env }
    Object.assign(process.env, { HOME: env['HOME'] })
    for (const name of ['XDG_STATE_HOME', 'XDG_DATA_HOME', 'OPENCODE_DB']) delete process.env[name]
    try {
      await keep(OWN, process.env, { conversations: [{ id: 'ses_own', at: 1 }] })
      await keep(ROM, process.env, { conversations: [{ id: 'ses_rom', at: 1 }] })
      const resume = (id: string) => opencodeAgent().resumeCommand!({ id, cwd: '/ws' })
      assert.equal(resume('ses_own'), "mkdir -p '/ws' && cd '/ws' && opencode --session ses_own")
      assert.equal(resume('ses_rom'), `mkdir -p '/ws' && cd '/ws' && OPENCODE_DB='${accountFile(ROM, process.env)}' opencode --session ses_rom --standalone`)
    } finally {
      for (const name of ['HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'OPENCODE_DB']) {
        if (was[name] === undefined) delete process.env[name]
        else process.env[name] = was[name]
      }
    }
  }))

const KEY = { type: 'key' }
const INTEGRATIONS = [
  { id: 'zed', name: 'Zed', methods: [KEY] },
  { id: 'azure', name: 'Azure', methods: [{ type: 'key', form: [{ key: 'resourceName', required: true }] }] },
  { id: 'openrouter', name: 'OpenRouter', methods: [KEY, { type: 'env', names: [] }] },
  { id: 'github-copilot', name: 'GitHub Copilot', methods: [{ id: 'device', type: 'oauth', form: [{ key: 'deploymentType', required: true, options: [{ value: 'github.com' }, { value: 'enterprise' }] }, { key: 'enterpriseUrl', required: true, when: [{}] }] }] },
  { id: 'poe', name: 'Poe', methods: [{ id: 'browser', type: 'oauth' }] },
  { id: 'openai', name: 'OpenAI', methods: [{ id: 'chatgpt-browser', type: 'oauth' }, { id: 'chatgpt-headless', type: 'oauth' }, KEY] },
]

test('the providers: the common ones first, each with its ways in, and none that asks for more than a login', async () => {
  const { server } = scripted(() => INTEGRATIONS)
  assert.deepEqual(await opencodeLogins(server).providers!.list({}), [
    { id: 'openai', name: 'ChatGPT', page: true, key: true, common: true },
    { id: 'github-copilot', name: 'GitHub Copilot', page: true, common: true },
    { id: 'openrouter', name: 'OpenRouter', key: true, common: true },
    { id: 'poe', name: 'Poe', page: true },
    { id: 'zed', name: 'Zed', key: true },
  ])
})

/** A sign-in on a server whose attempt is `attempt`, which then goes as `then` says. */
function signingIn(attempt: object, then: object) {
  return scripted((method, path) => {
    if (path === '/api/integration') return INTEGRATIONS
    if (path === '/api/credential') return [{ id: 'cred_old', integrationID: 'openai' }, { id: 'cred_other', integrationID: 'poe' }]
    if (method === 'POST' && path.endsWith('/oauth')) return { attemptID: 'a1', url: 'https://example.com/device', mode: 'auto', ...attempt }
    return method === 'GET' ? then : undefined
  })
}

test('a sign-in on a page: the code to type, in place of the login there before', () =>
  inHome(async env => {
    const { server, asked } = signingIn({ instructions: 'Enter code: ABCD-1234' }, { status: 'complete' })
    const told: string[] = []
    const signed = await opencodeLogins(server).providers!.signIn(ROM, 'openai', undefined, { onCode: (code, url) => told.push(code, url) }, env)
    assert.deepEqual([signed, told], [{ ok: true, login: 'opencode-rom' }, ['ABCD-1234', 'https://example.com/device']])
    assert.ok(asked.every(({ file }) => file === accountFile(ROM, env)))
    assert.deepEqual(asked.find(({ call }) => call.endsWith('/connect/oauth'))?.body, { methodID: 'chatgpt-headless', label: 'ChatGPT', answer: {} })
    assert.deepEqual(asked.filter(({ call }) => call.startsWith('DELETE')).map(({ call }) => call), ['DELETE /api/credential/cred_old'])
  }))

test('a page whose address is brought back; one that works only in a browser here, where there is none', () =>
  inHome(async env => {
    const pasted = signingIn({ paste: true }, { status: 'complete' })
    await opencodeLogins(pasted.server).providers!.signIn(ROM, 'poe', undefined, { onLink: (_url, paste) => void paste('http://localhost/callback?code=1') }, env)
    assert.deepEqual(pasted.asked.find(({ call }) => call.endsWith('/a1/complete'))?.body, { code: 'http://localhost/callback?code=1' })
    const here = signingIn({}, { status: 'pending' })
    assert.deepEqual(await opencodeLogins(here.server).providers!.signIn(ROM, 'poe', undefined, {}, env), { ok: false, error: "Poe's sign-in page works only in a browser on this computer, which has none. Use an API key." })
  }))

test('a new account whose first sign-in does not go through leaves nothing behind, cancelled or failed', () =>
  inHome(async env => {
    const tried = async (then: object, said: SignInSaid) => opencodeLogins(signingIn({ instructions: 'Enter code: ABCD-1234' }, then).server).providers!.signIn(undefined, 'github-copilot', undefined, said, env)
    assert.deepEqual(await tried({ status: 'failed', message: 'Access denied' }, {}), { ok: false, error: 'Access denied' })
    assert.deepEqual(await tried({ status: 'pending' }, { signal: AbortSignal.abort() }), { ok: false, error: 'The sign-in was cancelled.' })
    assert.deepEqual(readdirSync(dirname(accountFolder(ROM, env))), [])
  }))

test('an API key goes in under its provider’s name; whether an account has a model is what its server lists', () =>
  inHome(async env => {
    const { server, asked } = scripted((_method, path) => (path === '/api/integration' ? INTEGRATIONS : path === '/api/credential' ? [] : path === '/api/model' ? [{ providerID: 'openrouter', id: 'anthropic/claude' }] : undefined))
    const providers = opencodeLogins(server).providers!
    const signed = await providers.signIn(undefined, 'openrouter', 'sk-1', {}, env)
    assert.ok(signed.ok && /^opencode-[0-9a-f]{12}$/.test(signed.login))
    assert.deepEqual(asked.find(({ call }) => call.startsWith('POST'))?.body, { key: 'sk-1', label: 'OpenRouter' })
    assert.equal(await providers.hasModel(ROM, 'openrouter/anthropic/claude', env), true)
    assert.equal(providers.of('openrouter/anthropic/claude'), 'openrouter')
  }))

test("a provider's limit is the account's, with when it frees; the free models' is no account's", () => {
  const limit = (errorName: string, more: object = {}) => OPENCODE.limit!({ code: -32603, message: 'no', data: { errorName, ...more } })
  assert.deepEqual(limit('provider.quota'), {})
  const after = limit('provider.chatgpt-limit', { retryAfterMs: 60_000 })!.resetsAt!
  assert.ok(Math.abs(after - Date.now() - 60_000) < 5_000)
  assert.ok(limit('provider.rate-limit')!.resetsAt! > Date.now())
  assert.deepEqual([limit('provider.free-limit', { retryAfterMs: 1 }), limit('provider.auth'), OPENCODE.limit!({ code: 0, message: 'no' })], [undefined, undefined, undefined])
})
