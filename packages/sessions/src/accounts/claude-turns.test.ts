import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Readable, Writable } from 'node:stream'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SpawnLike, SpawnedProcess, DriverEvent } from '@openagt/agent-driver'
import { accountRotation, UsageLimitError } from './rotation.js'
import { addAccount, markLimited, OWN_NAME, renameAccount, readAccounts, usableAccounts, removeAccount } from './accounts.js'
import { switchedAccountPrompt } from '../log/go-on.js'
import { CLAUDE_TOKEN_ENV, ClaudeCodeDriver, claudeAccountsDir, claudeLogins } from '@openagt/agent-driver-claude-code'

// Claude Code's turns on the person's accounts: an added one's folder for Claude Code's own in the
// turn's environment, and the next free account going on with the same conversation at a limit (the
// rotation is the same for every agent, `rotation.ts`).

const HOUR = 60 * 60_000
const NOW = Date.parse('2026-10-22T12:00:00Z')

/** The accounts' file, and a home of the test's own: where added accounts' folders and the person's Claude folder are. */
function withFile(body: (path: string, home: Home) => Promise<void> | void): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude-accounts-'))
    const env = { HOME: dir }
    const home: Home = {
      env,
      add(name, login, signedIn = true) {
        addAccount(name, login, join(dir, 'accounts.json'))
        const folder = join(claudeAccountsDir(env), login)
        mkdirSync(folder, { recursive: true })
        if (signedIn) writeFileSync(join(folder, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: `${name}-uuid` } }))
        return folder
      },
    }
    try {
      await body(join(dir, 'accounts.json'), home)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

/** A test's home: its environment, and an added account signed in there, its folder answered. */
interface Home {
  env: NodeJS.ProcessEnv
  add(name: string, login: string, signedIn?: boolean): string
}

const DANI = 'acct-00000000000000da'
const ROM = 'acct-00000000000000a0'

/** Which login a turn ran on: an added account's folder by its name, else the person's own. */
const on = (spawned: Spawned): string => spawned.env['CLAUDE_CONFIG_DIR']?.split('/').pop() ?? 'own'

/** What Claude Code says when the account's limit stops a turn, as a real one did: the line says `rejected`, then its own message. */
const LIMITED = (resetsAt: number): string[] => [
  JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
  JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: resetsAt / 1000, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt: resetsAt / 1000 }, seven_day: { utilization: 0.61, resetsAt: (NOW + 48 * HOUR) / 1000 } } } }),
  JSON.stringify({ type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text: "You've hit your limit · resets 2pm" }] } }),
  JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your limit · resets 2pm", session_id: 's1' }),
]
const DONE = (said: string, util = 0.2): string[] => [
  JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
  JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt: (NOW + HOUR) / 1000, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: util, resetsAt: (NOW + HOUR) / 1000 } } } }),
  JSON.stringify({ type: 'result', subtype: 'success', result: said, session_id: 's1' }),
]

interface Spawned {
  args: string[]
  env: NodeJS.ProcessEnv
  stdin: string
}

/** Claude Code stand-in: each turn says the next lines given, and what it was started with is kept. */
function turns(said: { lines: string[]; code?: number }[], seen: Spawned[]): SpawnLike {
  return (_cmd, args, opts) => {
    const next = said[seen.length] ?? { lines: [] }
    const spawned: Spawned = { args: [...args], env: opts.env ?? {}, stdin: '' }
    seen.push(spawned)
    const stdout = Readable.from([next.lines.map(l => l + '\n').join('')])
    const stdin = new Writable({ write: (chunk, _e, cb) => ((spawned.stdin += String(chunk)), cb()) })
    const proc: SpawnedProcess = {
      stdout,
      stderr: Readable.from([]),
      stdin,
      on(event, listener) {
        if (event === 'close') stdout.on('end', () => (listener as (c: number | null) => void)(next.code ?? 0))
        return proc
      },
      kill: () => undefined,
    }
    return proc
  }
}

test('a turn the account\'s limit stops goes on in the same conversation on the next free account, told so, and the chat says why; each account keeps its windows', withFile(async (path, home) => {
  home.add('Dani', DANI)
  renameAccount(OWN_NAME, 'Rom', path)
  const seen: Spawned[] = []
  const events: DriverEvent[] = []
  const frees = NOW + 2 * HOUR
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: LIMITED(frees), code: 1 }, { lines: DONE('finished') }], seen), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, now: () => NOW }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  const turn = await session.prompt('fix the bug')
  assert.equal(turn.text, 'finished')
  assert.equal(seen.length, 2)
  // The person's own login as Claude Code keeps it, then Dani's folder in the turn's environment alone.
  assert.deepEqual(seen.map(on), ['own', DANI])
  // The same conversation, told to go on: the prompt is in it already.
  assert.deepEqual(seen[1]!.args.slice(seen[1]!.args.indexOf('--resume'), seen[1]!.args.indexOf('--resume') + 2), ['--resume', 's1'])
  assert.match(seen[1]!.stdin, new RegExp(switchedAccountPrompt('Claude').slice(0, 30)))
  assert.doesNotMatch(seen[1]!.stdin, /fix the bug/)
  assert.deepEqual(events.filter(e => e.type === 'notice'), [{ type: 'notice', message: "↻ Switched to Dani's Claude: Rom's hit its limit, free again in 2 h." }])
  const after = readAccounts(path)
  assert.equal(after.find(a => a.name === 'Rom')?.limitedUntil, frees)
  assert.deepEqual(after.find(a => a.name === 'Rom')?.windows?.map(w => [w.window, w.percentUsed]), [['five_hour', 100], ['seven_day', 61]])
  assert.deepEqual(after.find(a => a.name === 'Dani')?.windows?.map(w => [w.window, w.percentUsed]), [['five_hour', 20]])
  // The session stays on Dani's: the next turn does not try Rom's again.
  await session.prompt('and the test').catch(() => undefined)
  assert.equal(on(seen[2]!), DANI)
  // Which account each turn takes is said, for the session's record: its line says it beside the model.
  assert.deepEqual(events.flatMap(e => (e.type === 'account' ? [e.account] : [])), ['Rom', 'Dani', 'Dani'])
}))

/** What Claude Code says when it refuses the account itself, as a real turn on Dani_4 said it (#3014, #3015): the agent's message with `error: oauth_org_not_allowed`, and the turn failing. */
const REFUSED = "Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due · Pay or renew at https://claude.ai/settings/billing (if you just paid, try again shortly)"
const API_ERROR = { is_api_error_message: true, api_error_status: 403, api_error_code: 'oauth_not_allowed_for_organization', api_error_type: 'permission_error', api_error_origin: 'first_party' }
const REFUSAL = (): string[] => [
  JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
  JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: REFUSED }] }, session_id: 's1', error: 'oauth_org_not_allowed', ...API_ERROR }),
  JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: REFUSED, session_id: 's1', terminal_reason: 'api_error', ...API_ERROR }),
]

test('an account Claude Code refuses (its plan, its payment) is passed over as a limit is, kept out for a few hours, said so, and no reading of its windows frees it sooner (#3014)', withFile(async (path, home) => {
  home.add('Dani_4', DANI)
  home.add('Dani', ROM)
  const seen: Spawned[] = []
  const events: DriverEvent[] = []
  let read = 0
  const logins = { ...claudeLogins(), usage: async () => (read++, [{ window: 'five_hour', percentUsed: 3 }]) }
  const driver = new ClaudeCodeDriver({ spawn: turns([{ lines: REFUSAL(), code: 1 }, { lines: DONE('answered') }], seen), env: home.env, accounts: accountRotation(logins, { ownLoginThere: () => false, path, prefer: 'Dani_4', now: () => NOW }) })
  const session = await driver.start({ cwd: '/ws', onEvent: e => events.push(e) })
  const turn = await session.prompt('answer the reply')
  assert.equal(turn.text, 'answered')
  assert.deepEqual(seen.map(on), [DANI, ROM])
  assert.match(seen[1]!.stdin, /Claude refused the account you ran on\. The work goes on now on another Claude account/)
  assert.deepEqual(events.filter(e => e.type === 'notice'), [{ type: 'notice', message: "↻ Switched to Dani's Claude: Claude refused Dani_4's, next try in 5 h." }])
  const dani4 = readAccounts(path).find(a => a.name === 'Dani_4')!
  assert.deepEqual([dani4.limitedUntil, dani4.refused], [NOW + 5 * HOUR, REFUSED])
  // A new session prefers Dani_4 still: its windows have room, yet it is not asked of them, and Dani takes the turn.
  const later: Spawned[] = []
  const again = await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('again') }], later), env: home.env, accounts: accountRotation(logins, { ownLoginThere: () => false, path, prefer: 'Dani_4', now: () => NOW + HOUR }) }).start({ cwd: '/ws' })
  assert.equal((await again.prompt('next')).text, 'again')
  assert.deepEqual(later.map(on), [ROM])
  assert.equal(read, 0)
}))

/** What Claude Code says of a sign-in that fails, as a real turn on a login past its time limit said it (#3179): the agent's message with `error: authentication_failed`, `login_expired` where the login has ended, and the turn failing. */
const ENDED = 'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again, or use `claude setup-token` and set CLAUDE_CODE_OAUTH_TOKEN for unattended jobs'
const SIGN_IN_FAILED = (params?: Record<string, unknown>): string[] => [
  JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
  JSON.stringify({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: ENDED }] }, session_id: 's1', error: 'authentication_failed', is_api_error_message: true, ...(params ? { api_error_params: params } : {}) }),
  JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: ENDED, session_id: 's1', api_error_status: null, terminal_reason: 'api_error' }),
]

test('an account whose login reached its time limit is passed over: the same conversation goes on with the next account, and no later turn tries it (#3179)', withFile(async (path, home) => {
  const folder = home.add('Suleiman', DANI)
  home.add('Rom', ROM)
  const seen: Spawned[] = []
  const events: DriverEvent[] = []
  const answers = turns([{ lines: SIGN_IN_FAILED({ login_expired: true }), code: 1 }, { lines: DONE('answered') }], seen)
  // Claude Code empties the login as it finds it ended, and writes why: here as the first turn starts.
  const spawn: SpawnLike = (cmd, args, opts) => {
    if (seen.length === 0) writeFileSync(join(folder, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0, loginEnded: 'time_limit' } }))
    return answers(cmd, args, opts)
  }
  const accounts = accountRotation(claudeLogins(), { ownLoginThere: () => false, path, prefer: 'Suleiman', now: () => NOW })
  const session = await new ClaudeCodeDriver({ spawn, env: home.env, accounts }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  assert.equal((await session.prompt('answer the comment')).text, 'answered')
  assert.deepEqual(seen.map(on), [DANI, ROM])
  assert.deepEqual(seen[1]!.args.slice(seen[1]!.args.indexOf('--resume'), seen[1]!.args.indexOf('--resume') + 2), ['--resume', 's1'])
  // Signed out, it is tried again once it is signed in to again, not after some hours: the notice names no time.
  assert.deepEqual(events.filter(e => e.type === 'notice'), [{ type: 'notice', message: "↻ Switched to Rom's Claude: Claude refused Suleiman's." }])
  // A new session prefers Suleiman still, days later too: signed out, it is not tried.
  const later: Spawned[] = []
  const again = accountRotation(claudeLogins(), { ownLoginThere: () => false, path, prefer: 'Suleiman', now: () => NOW + 72 * HOUR })
  assert.equal((await (await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('again') }], later), env: home.env, accounts: again }).start({ cwd: '/ws' })).prompt('next')).text, 'again')
  assert.deepEqual(later.map(on), [ROM])
}))

test("an ended login Claude Code keeps outside its folder (the Mac's Keychain) is kept out a few hours by what its turn said; a sign-in that failed on anything else fails the turn (#3179)", withFile(async (path, home) => {
  home.add('Suleiman', DANI)
  home.add('Rom', ROM)
  const accounts = accountRotation(claudeLogins(), { ownLoginThere: () => false, path, prefer: 'Suleiman', now: () => NOW })
  const failed: Spawned[] = []
  const other = await new ClaudeCodeDriver({ spawn: turns([{ lines: SIGN_IN_FAILED(), code: 1 }], failed), env: home.env, accounts }).start({ cwd: '/ws' })
  await assert.rejects(other.prompt('go'))
  assert.deepEqual(failed.map(on), [DANI])
  assert.equal(readAccounts(path).some(a => a.refused !== undefined), false)

  const seen: Spawned[] = []
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: SIGN_IN_FAILED({ login_expired: true }), code: 1 }, { lines: DONE('answered') }], seen), env: home.env, accounts }).start({ cwd: '/ws' })
  assert.equal((await session.prompt('go')).text, 'answered')
  assert.deepEqual(seen.map(on), [DANI, ROM])
  const out = readAccounts(path).find(a => a.name === 'Suleiman')!
  assert.deepEqual([out.limitedUntil, out.refused], [NOW + 5 * HOUR, ENDED])
}))

test("with one account a refused turn fails as before, and the account is kept out of unattended work (#3014)", withFile(async (path, home) => {
  home.add('Dani_4', DANI)
  home.add('Dani', ROM)
  const alone: Spawned[] = []
  const only = await new ClaudeCodeDriver({ spawn: turns([{ lines: REFUSAL(), code: 1 }], alone), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => false, path, only: ['Dani'], now: () => NOW }) }).start({ cwd: '/ws' })
  await assert.rejects(only.prompt('go'), (err: unknown) => !(err instanceof UsageLimitError))
  assert.deepEqual(alone.map(on), [ROM])
  assert.equal(readAccounts(path).find(a => a.name === 'Dani')?.refused, REFUSED)
}))

test("with one account a turn its limit stops fails as before, and the account is kept out of unattended work until the limit frees; one model's own limit keeps nothing out", withFile(async (path, home) => {
  const frees = NOW + 60 * HOUR
  const accounts = accountRotation(claudeLogins(), { ownLoginThere: () => true, path, now: () => NOW })
  const limited = async (lines: string[]) => {
    const session = await new ClaudeCodeDriver({ spawn: turns([{ lines, code: 1 }, { lines: DONE('fine') }], []), env: home.env, accounts }).start({ cwd: '/ws' })
    await assert.rejects(session.prompt('go'), (err: unknown) => !(err instanceof UsageLimitError))
    return session
  }
  // One model's week is used up, and the account's own windows have room: work on another model goes on.
  const oneModel = LIMITED(frees).map(line => line.replace('"rateLimitType":"five_hour"', '"rateLimitType":"seven_day_opus"').replace('"utilization":1,', '"utilization":0.4,'))
  await limited(oneModel)
  assert.equal(readAccounts(path)[0]?.limitedUntil, undefined)
  const session = await limited(LIMITED(frees))
  assert.equal(readAccounts(path)[0]?.limitedUntil, frees)
  // The person's own sessions still try it, and what is asked beside them is asked of it.
  assert.equal(accounts.first(home.env)?.name, OWN_NAME)
  assert.equal((await session.prompt('again')).text, 'fine')
}))

test('a message picks the account the session goes on on, the same conversation (#3017): one a limit keeps out is asked first, and passed over, said why, while it still is', withFile(async (path, home) => {
  home.add('Dani', DANI)
  renameAccount(OWN_NAME, 'Rom', path)
  const seen: Spawned[] = []
  const events: DriverEvent[] = []
  let full = true
  const logins = { ...claudeLogins(), usage: async () => [{ window: 'five_hour', percentUsed: full ? 100 : 40, resetsAt: NOW + HOUR }] }
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('one') }, { lines: DONE('two') }, { lines: DONE('three') }, { lines: DONE('four') }, { lines: DONE('five') }, { lines: DONE('six') }], seen), env: home.env, accounts: accountRotation(logins, { ownLoginThere: () => true, path, now: () => NOW }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('fix the bug')
  // Picked: this turn, on Dani's, goes on with the conversation; the session stays there, the next prompt picking none.
  await session.prompt('and the test', { account: 'Dani', resume: true })
  await session.prompt('and the docs', { resume: true })
  assert.deepEqual(seen.map(on), ['own', DANI, DANI])
  assert.deepEqual(seen[1]!.args.slice(seen[1]!.args.indexOf('--resume'), seen[1]!.args.indexOf('--resume') + 2), ['--resume', 's1'])
  assert.match(seen[1]!.stdin, /and the test/)
  // Rom's at its limit, picked: its agent says it still is, so the turn goes on on Dani's, and says why.
  markLimited('Rom', NOW + HOUR, NOW, path)
  await session.prompt('back to Rom', { account: 'Rom', resume: true })
  assert.equal(on(seen[3]!), DANI)
  // Its limit gone before its time (a bigger plan): picked again, it takes the turn.
  full = false
  await session.prompt('Rom again', { account: 'Rom', resume: true })
  assert.equal(on(seen[4]!), 'own')
  // An account the session may not use is no pick: it stays where it is, saying so.
  await session.prompt('elsewhere', { account: 'Ada', resume: true })
  assert.equal(on(seen[5]!), 'own')
  assert.deepEqual(events.filter(e => e.type === 'notice'), [
    { type: 'notice', message: "Rom's Claude account is still at its limit: the session continues on Dani's." },
    { type: 'notice', message: "Ada is not one of the Claude accounts this session can use: the session continues on Rom's." },
  ])
  assert.deepEqual(events.flatMap(e => (e.type === 'account' ? [e.account] : [])), ['Rom', 'Dani', 'Dani', 'Dani', 'Rom', 'Rom'])
}))

test('an account its agent refused, picked, is passed over with its reason (#3017)', withFile(async (path, home) => {
  home.add('Dani', DANI)
  renameAccount(OWN_NAME, 'Rom', path)
  markLimited('Dani', undefined, NOW, path, REFUSED)
  const seen: Spawned[] = []
  const events: DriverEvent[] = []
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('one') }], seen), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, now: () => NOW }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  await session.prompt('go', { account: 'Dani' })
  assert.deepEqual(seen.map(on), ['own'])
  assert.deepEqual(events.filter(e => e.type === 'notice'), [{ type: 'notice', message: "Claude refused Dani's account: the session continues on Rom's." }])
}))

test('a session starts on the account it was told to; with every account at its limit the turn ends, saying which frees first', withFile(async (path, home) => {
  home.add('Dani', DANI)
  const seen: Spawned[] = []
  const driver = new ClaudeCodeDriver({ spawn: turns([{ lines: LIMITED(NOW + 3 * HOUR), code: 1 }, { lines: LIMITED(NOW + HOUR), code: 1 }], seen), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, prefer: 'Dani', now: () => NOW }) })
  const session = await driver.start({ cwd: '/ws' })
  await assert.rejects(session.prompt('go'), (err: unknown) => err instanceof UsageLimitError && err.message === `All 2 Claude accounts are at their limit: ${OWN_NAME}'s is free again in 1 h.`)
  assert.deepEqual(seen.map(on), [DANI, 'own'])
  // Nothing is started while every account is out.
  await assert.rejects(session.prompt('again'), UsageLimitError)
  assert.equal(seen.length, 2)
}))

test('with an account its agent refused among those that are out, the turn does not end as if each only had to wait', withFile(async (path, home) => {
  home.add('Dani', DANI)
  const driver = () => new ClaudeCodeDriver({ spawn: turns([], []), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, now: () => NOW }) })
  const says = async (words: string) => {
    const session = await driver().start({ cwd: '/ws' })
    await assert.rejects(session.prompt('go'), (err: unknown) => err instanceof UsageLimitError && (assert.equal(err.message, words), true))
  }
  markLimited(OWN_NAME, NOW + 3 * HOUR, NOW, path)
  markLimited('Dani', undefined, NOW, path, REFUSED)
  await says(`No Claude account can be used now: Claude refused Dani's, and ${OWN_NAME}'s is at its limit, free again in 3 h. Settings › Accounts says why.`)
  markLimited(OWN_NAME, undefined, NOW, path, REFUSED)
  await says(`No Claude account can be used now: Claude refused ${OWN_NAME}'s and Dani's. Settings › Accounts says why.`)
}))

test('a limit line on a turn that went through, a turn that failed on something else, and a stopped turn are no limit to switch over', withFile(async (path, home) => {
  home.add('Dani', DANI)
  const rejected = LIMITED(NOW + HOUR).slice(0, 2)
  const seen: Spawned[] = []
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: [...rejected, JSON.stringify({ type: 'result', result: 'done anyway', session_id: 's1' })] }, { lines: ['{}'], code: 1 }], seen), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, now: () => NOW }) }).start({ cwd: '/ws' })
  assert.equal((await session.prompt('go')).text, 'done anyway')
  await assert.rejects(session.prompt('again'))
  assert.equal(seen.length, 2)
  assert.equal(readAccounts(path).some(a => a.limitedUntil !== undefined), false)

  const stop = new AbortController()
  const stoppedSeen: Spawned[] = []
  const stopped = await new ClaudeCodeDriver({ spawn: turns([{ lines: LIMITED(NOW + HOUR), code: 1 }], stoppedSeen), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, now: () => NOW }) }).start({ cwd: '/ws', signal: stop.signal })
  stop.abort()
  await assert.rejects(stopped.prompt('go'))
  assert.equal(stoppedSeen.length <= 1, true)
}))

test('without accounts a turn runs on whatever login Claude Code has, and a limit ends it as before', async () => {
  const seen: Spawned[] = []
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: LIMITED(NOW + HOUR), code: 1 }], seen), env: { [CLAUDE_TOKEN_ENV]: 'the-servers-own' } }).start({ cwd: '/ws' })
  await assert.rejects(session.prompt('go'), (err: unknown) => !(err instanceof UsageLimitError))
  assert.deepEqual(seen.map(s => s.env[CLAUDE_TOKEN_ENV]), ['the-servers-own'])
})

test('with one account there is no choice: a turn tries it whatever a limit said of it before, and keeps nothing; which one it is on is said all the same (#2776)', withFile(async (path, home) => {
  markLimited(OWN_NAME, NOW + HOUR, NOW, path)
  const seen: Spawned[] = []
  const events: DriverEvent[] = []
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('fine') }], seen), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, now: () => NOW }) }).start({ cwd: '/ws', onEvent: e => events.push(e) })
  assert.equal((await session.prompt('go')).text, 'fine')
  assert.equal(readAccounts(path)[0]?.windows, undefined)
  // For the session's record: its line says the account with how full it is, as with two or more.
  assert.deepEqual(events.flatMap(e => (e.type === 'account' ? [e.account] : [])), [OWN_NAME])
}))

test('a project’s own few: its sessions use only the accounts it names, in the file’s order; one named is that one’s login; none still there fails the turn, saying so', withFile(async (path, home) => {
  home.add('Dani', DANI)
  home.add('Rom', ROM)
  const seen: Spawned[] = []
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: LIMITED(NOW + HOUR), code: 1 }, { lines: DONE('done') }], seen), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, only: ['Rom', 'Dani'], now: () => NOW }) }).start({ cwd: '/ws' })
  assert.equal((await session.prompt('go')).text, 'done')
  // Never the person's own: Dani's first (the file's order), then Rom's.
  assert.deepEqual(seen.map(on), [DANI, ROM])

  const one: Spawned[] = []
  await (await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('fine') }], one), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, only: ['Rom'], now: () => NOW }) }).start({ cwd: '/ws' })).prompt('go')
  assert.deepEqual(one.map(on), [ROM])

  assert.deepEqual(usableAccounts(readAccounts(path), undefined).map(a => a.name), [OWN_NAME, 'Dani', 'Rom'])
  const none: Spawned[] = []
  const gone = await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('fine') }], none), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, only: ['Gone', 'Left'], now: () => NOW }) }).start({ cwd: '/ws' })
  await assert.rejects(gone.prompt('go'), { message: "This computer has none of the Claude accounts ticked in this session's agent profile: Gone, Left. Tick one it has in Settings › Agent profiles." })
  assert.equal(none.length, 0, 'never on an account that was left out')
}))

/** Claude Code's answer to the `initialize` a model list asks with. */
const INITIALIZED = [JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'models', response: { models: [{ value: 'opus', displayName: 'Opus 5.5', resolvedModel: 'claude-opus-5-5' }] } } })]

test("an added account's turn runs in its folder, linked to the person's conversations and setup, with no login handed in beside it; one signed out takes no turn", withFile(async (path, home) => {
  const folder = home.add('Dani', DANI)
  home.add('Rom', ROM, false)
  const personal = join(home.env['HOME']!, '.claude')
  mkdirSync(join(personal, 'skills'), { recursive: true })
  writeFileSync(join(personal, 'settings.json'), '{}')
  const seen: Spawned[] = []
  const env = { ...home.env, [CLAUDE_TOKEN_ENV]: 'the-servers-own' }
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('done') }], seen), env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, prefer: 'Rom', only: ['Dani', 'Rom'], now: () => NOW }) }).start({ cwd: '/ws' })
  assert.equal((await session.prompt('go')).text, 'done')
  // Rom's, the one to start on but signed out, is passed over.
  assert.deepEqual(seen.map(on), [DANI])
  assert.equal(seen[0]!.env['CLAUDE_CONFIG_DIR'], folder)
  assert.equal(seen[0]!.env[CLAUDE_TOKEN_ENV], undefined, "the computer's own login is not the account's")
  for (const name of ['projects', 'skills', 'settings.json']) assert.equal(lstatSync(join(folder, name)).isSymbolicLink() && readlinkSync(join(folder, name)), join(personal, name))
  assert.equal(existsSync(join(folder, 'CLAUDE.md')), false, 'nothing the person does not have')
}))

test('the models are asked on the account a session starts on, in its folder: what a session there is given', withFile(async (path, home) => {
  const folder = home.add('Dani', DANI)
  const seen: Spawned[] = []
  const models = await new ClaudeCodeDriver({ spawn: turns([{ lines: INITIALIZED }], seen), env: home.env, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, prefer: 'Dani', now: () => NOW }) }).listModels()
  assert.deepEqual(models.map(m => m.name), ['Opus 5.5'])
  assert.equal(seen[0]!.env['CLAUDE_CONFIG_DIR'], folder)

  // Without accounts, on whatever login Claude Code has.
  const plain: Spawned[] = []
  await new ClaudeCodeDriver({ spawn: turns([{ lines: INITIALIZED }], plain), env: {} }).listModels()
  assert.equal(plain[0]!.env[CLAUDE_TOKEN_ENV], undefined)
}))

test('the models of a login in the environment are asked in a folder of their own, removed after; the person\'s own login in their folder', withFile(async path => {
  const there: boolean[] = []
  const asked = (seen: Spawned[]): SpawnLike => {
    const spawn = turns([{ lines: INITIALIZED }], seen)
    return (cmd, args, opts) => {
      const folder = opts.env?.['CLAUDE_CONFIG_DIR']
      there.push(folder !== undefined && existsSync(folder))
      return spawn(cmd, args, opts)
    }
  }
  const closed = () => new Promise(resolve => setImmediate(resolve))
  const own = { CLAUDE_CONFIG_DIR: '/home/me/.claude' }

  // A server person's login, in the environment Claude Code is started with.
  const person: Spawned[] = []
  await new ClaudeCodeDriver({ spawn: asked(person), env: { ...own, [CLAUDE_TOKEN_ENV]: 'sk-ant-oat01-rom' } }).listModels()
  await closed()
  const folder = person[0]!.env['CLAUDE_CONFIG_DIR']!
  assert.notEqual(folder, own.CLAUDE_CONFIG_DIR)
  assert.equal(there[0], true)
  assert.equal(existsSync(folder), false)

  const mine: Spawned[] = []
  await new ClaudeCodeDriver({ spawn: asked(mine), env: own, accounts: accountRotation(claudeLogins(), { ownLoginThere: () => true, path, now: () => NOW }) }).listModels()
  assert.equal(mine[0]!.env['CLAUDE_CONFIG_DIR'], own.CLAUDE_CONFIG_DIR)
}))

test('the person\'s own login first and not there: a session takes the next account, and a limit there hands over past it; alone it is still tried', withFile(async (path, home) => {
  home.add('Dani', DANI)
  const rotation = accountRotation(claudeLogins(), { path, now: () => NOW, ownLoginThere: () => false })
  assert.equal(rotation.first(home.env)?.name, 'Dani')
  const seen: Spawned[] = []
  const session = await new ClaudeCodeDriver({ spawn: turns([{ lines: DONE('fine') }], seen), env: home.env, accounts: rotation }).start({ cwd: '/w' })
  await session.prompt('go')
  assert.deepEqual(seen.map(on), [DANI])
  removeAccount('Dani', path)
  assert.equal(rotation.first(home.env)?.name, 'This computer')
}))
