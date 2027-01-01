import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { PassThrough, Readable } from 'node:stream'
import type { SpawnLike, SpawnedProcess } from '@openagt/agent-driver'
import { askCodex } from './codex-ask.js'
import { accountHome, codexAccountsDir, codexWho, codexWindows, loginCodex, readCodexUsage } from './codex-accounts.js'

async function inDir(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'codex-accounts-'))
  try {
    await body(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** A login as Codex keeps it, for a person in a workspace. */
function auth(user: string, workspace: string, name?: string): string {
  const claims = { sub: `auth0|${user}`, email: `${user}@example.com`, ...(name !== undefined ? { name } : {}), 'https://api.openai.com/auth': { chatgpt_user_id: user, chatgpt_account_id: workspace, chatgpt_plan_type: 'pro' } }
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return JSON.stringify({ auth_mode: 'chatgpt', tokens: { id_token: `${part({ alg: 'none' })}.${part(claims)}.sig`, access_token: 'a', refresh_token: 'r', account_id: workspace } })
}

type Reply = (method: string, params: Record<string, unknown>, send: (msg: unknown) => void, home: string) => void

/** What a fake app server was started with, and every message it read. */
interface Seen {
  env: NodeJS.ProcessEnv
  messages: { method?: string; params?: Record<string, unknown> }[]
}

/** A fake `codex app-server`: `initialize` answered, every other request handed to `reply`; it exits once stdin closes. */
function fakeServer(reply: Reply, seen: Seen[] = []): SpawnLike {
  return (_command, _args, opts) => {
    const record: Seen = { env: opts.env, messages: [] }
    seen.push(record)
    const stdin = new PassThrough()
    const stdout = new PassThrough()
    let closer: ((code: number | null) => void) | undefined
    let exited = false
    const send = (msg: unknown) => void (exited || stdout.write(`${JSON.stringify(msg)}\n`))
    createInterface({ input: stdin }).on('line', line => {
      const msg = JSON.parse(line) as { id?: number; method?: string; params?: Record<string, unknown> }
      record.messages.push(msg)
      if (msg.id === undefined || msg.method === undefined) return
      if (msg.method === 'initialize') return send({ id: msg.id, result: {} })
      reply(msg.method, { ...msg.params, id: msg.id }, send, opts.env['CODEX_HOME'] ?? '')
    })
    stdin.on('finish', () => {
      exited = true
      stdout.end()
      stdout.on('end', () => setImmediate(() => closer?.(0)))
      stdout.resume()
    })
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from([]),
      stdin,
      on(event, listener) {
        if (event === 'close') closer = listener as (code: number | null) => void
        return proc
      },
      kill: () => undefined,
    }
    return proc
  }
}

test('the Codex accounts\' logins are under the state directory, a folder each', () => {
  assert.equal(codexAccountsDir({ XDG_STATE_HOME: '/s' }), '/s/agent-driver/codex-accounts')
  assert.equal(codexAccountsDir({ HOME: '/home/rom' }), '/home/rom/.local/state/agent-driver/codex-accounts')
})

test('a turn on an added account runs from a home with its own login and the conversations of the person\'s home; their own setup too only when the session loads it', () =>
  inDir(async dir => {
    const base = join(dir, 'base')
    const folder = join(dir, 'acct')
    await mkdir(join(base, 'skills'), { recursive: true })
    await writeFile(join(base, 'config.toml'), 'model = "x"\n')
    await writeFile(join(base, 'AGENTS.md'), 'be kind\n')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'auth.json'), auth('dani', 'ws'))

    const plain = await accountHome(folder, base, false)
    assert.equal(plain, join(folder, 'plain'))
    assert.equal(await readlink(join(plain, 'auth.json')), join(folder, 'auth.json'))
    assert.equal(await readlink(join(plain, 'sessions')), join(base, 'sessions'))
    // An archive the person does not have is not made in their home.
    assert.equal(await lstat(join(base, 'archived_sessions')).catch(() => undefined), undefined)
    assert.equal(await lstat(join(plain, 'config.toml')).catch(() => undefined), undefined)

    const home = await accountHome(folder, base, true)
    assert.equal(home, join(folder, 'home'))
    for (const name of ['sessions', 'config.toml', 'AGENTS.md', 'skills']) assert.equal(await readlink(join(home, name)), join(base, name))
    // What the person does not have is not linked to.
    assert.equal(await lstat(join(home, 'rules')).catch(() => undefined), undefined)
    // Asked again, it is the same, and something Codex put in a link's place is kept.
    await rm(join(home, 'AGENTS.md'))
    await writeFile(join(home, 'AGENTS.md'), 'its own\n')
    assert.equal(await accountHome(folder, base, true), home)
    assert.equal(await readFile(join(home, 'AGENTS.md'), 'utf8'), 'its own\n')
    assert.equal(await readlink(join(home, 'config.toml')), join(base, 'config.toml'))
  }))

test('who a Codex home is signed in as: the name, the email and the plan, each where it is said; one person in one workspace is one account', () =>
  inDir(async dir => {
    const write = async (name: string, text: string) => (await mkdir(join(dir, name)), writeFile(join(dir, name, 'auth.json'), text))
    await write('a', auth('dani', 'ws-1', 'Dani'))
    await write('b', auth('dani', 'ws-1'))
    await write('c', auth('dani', 'ws-2'))
    await write('d', 'not json')
    const [a, b, c, d] = await Promise.all(['a', 'b', 'c', 'd'].map(name => codexWho(join(dir, name))))
    assert.deepEqual([a!.name, a!.email, a!.plan], ['Dani', 'dani@example.com', 'pro'])
    assert.deepEqual([b!.name, b!.email], [undefined, 'dani@example.com'])
    assert.equal(a!.key, b!.key)
    assert.notEqual(a!.key, c!.key)
    assert.deepEqual(d, {})
    assert.deepEqual(await codexWho(join(dir, 'none')), {})
  }))

test('Codex\'s rate-limit windows are named by how long they last, full ones capped, and missing ones left out', () => {
  assert.deepEqual(
    codexWindows({
      primary: { usedPercent: 7, windowDurationMins: 43200, resetsAt: 1795029111 },
      secondary: null,
    }),
    [{ window: 'thirty_day', percentUsed: 7, resetsAt: 1795029111000 }],
  )
  assert.deepEqual(
    codexWindows({ primary: { usedPercent: 120, windowDurationMins: 300, resetsAt: 1 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 2 } }).map(w => [w.window, w.percentUsed]),
    [
      ['five_hour', 100],
      ['seven_day', 40],
    ],
  )
  assert.deepEqual(codexWindows(null), [])
  // A model with a limit of its own (`limitId`) says its windows the same way: they are not the account's.
  const full = { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1 }, secondary: null }
  assert.deepEqual(codexWindows({ ...full, limitId: 'codex_bengalfox' }), [])
  assert.equal(codexWindows({ ...full, limitId: 'codex' }).length, 1)
})

test('a Codex probe that closes stdin before answering fails without crashing its caller', async () => {
  const spawn: SpawnLike = () => {
    const stdin = new PassThrough()
    const child: SpawnedProcess = {
      stdin,
      stdout: null,
      stderr: Readable.from(['Codex is unavailable.']),
      on(event, listener) {
        if (event === 'close') stdin.once('close', () => (listener as (code: number) => void)(1))
        return child
      },
      kill: () => undefined,
    }
    stdin.on('data', () => stdin.destroy(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })))
    return child
  }
  await assert.rejects(askCodex({ home: '/accounts/test', spawn }), /Codex ended before it answered: Codex is unavailable/)
})

test('how full an account is, read now from its own home', async () => {
  const seen: Seen[] = []
  const windows = await readCodexUsage({
    home: '/accounts/dani/plain',
    env: {},
    spawn: fakeServer((method, params, send) => {
      if (method === 'account/rateLimits/read') send({ id: params['id'], result: { rateLimits: { primary: { usedPercent: 0, windowDurationMins: 43200, resetsAt: 10 }, secondary: null } } })
    }, seen),
  })
  assert.deepEqual(windows, [{ window: 'thirty_day', percentUsed: 0, resetsAt: 10_000 }])
  assert.equal(seen[0]!.env['CODEX_HOME'], '/accounts/dani/plain')
})

test('a new account signs in in this computer\'s browser into a folder of its own; one that does not sign in leaves no folder', () =>
  inDir(async dir => {
    const opened: string[] = []
    const told: string[] = []
    const seen: Seen[] = []
    const signedIn = await loginCodex({
      dir,
      env: {},
      open: url => opened.push(url),
      onUrl: url => told.push(url),
      spawn: fakeServer((method, params, send, home) => {
        if (method !== 'account/login/start') return
        send({ id: params['id'], result: { type: 'chatgpt', loginId: 'l1', authUrl: 'https://auth.example/sign-in' } })
        void writeFile(join(home, 'auth.json'), auth('dani', 'ws', 'Dani')).then(() => send({ method: 'account/login/completed', params: { loginId: 'l1', success: true, error: null } }))
      }, seen),
    })
    assert.ok(signedIn.ok)
    assert.deepEqual(opened, ['https://auth.example/sign-in'])
    assert.deepEqual(told, ['https://auth.example/sign-in'])
    assert.deepEqual(seen[0]!.messages.find(m => m.method === 'account/login/start')?.params, { type: 'chatgpt' })
    assert.equal(signedIn.who.name, 'Dani')
    assert.match(signedIn.login, /^codex-[0-9a-f]{12}$/)
    assert.equal(seen[0]!.env['CODEX_HOME'], join(dir, signedIn.login))
    assert.equal((await stat(join(dir, signedIn.login))).mode & 0o777, 0o700)

    const refused = await loginCodex({
      dir,
      env: {},
      open: () => {},
      spawn: fakeServer((method, params, send) => {
        if (method !== 'account/login/start') return
        send({ id: params['id'], result: { type: 'chatgpt', loginId: 'l2', authUrl: 'https://auth.example/sign-in' } })
        send({ method: 'account/login/completed', params: { loginId: 'l2', success: false, error: 'Login was not completed' } })
      }),
    })
    assert.deepEqual(refused, { ok: false, error: 'Login was not completed' })
    assert.deepEqual(await readdir(dir), [signedIn.login])
  }))

test('with no browser here, a new account signs in with a code typed on another device, and no browser is opened', () =>
  inDir(async dir => {
    const opened: string[] = []
    const codes: [string, string][] = []
    const seen: Seen[] = []
    const signedIn = await loginCodex({
      dir,
      env: {},
      open: url => opened.push(url),
      onCode: (code, url) => codes.push([code, url]),
      spawn: fakeServer((method, params, send, home) => {
        if (method !== 'account/login/start') return
        send({ id: params['id'], result: { type: 'chatgptDeviceCode', loginId: 'l1', userCode: 'KQ7M-4XPD', verificationUrl: 'https://auth.example/codex/device' } })
        void writeFile(join(home, 'auth.json'), auth('dani', 'ws', 'Dani')).then(() => send({ method: 'account/login/completed', params: { loginId: 'l1', success: true, error: null } }))
      }, seen),
    })
    assert.ok(signedIn.ok)
    assert.deepEqual(seen[0]!.messages.find(m => m.method === 'account/login/start')?.params, { type: 'chatgptDeviceCode' })
    assert.deepEqual(codes, [['KQ7M-4XPD', 'https://auth.example/codex/device']])
    assert.deepEqual(opened, [])
    assert.equal(signedIn.who.name, 'Dani')
  }))
