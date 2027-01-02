import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { readTeam, type TeamPerson } from '@openagt/team'
import type { AnsweredRoute } from '../app.js'
import type { TeammateAccount } from '../plugin.js'
import { startDashboard, type Dashboard } from '../dashboard/server.js'
import { testDashboardOptions } from '../dashboard-rpc/test-context.js'
import type { GitHubSignIn, Poll } from './github-sign-in.js'
import { computerName } from '../computer-name.js'
import { teamStore } from './team-file.js'
import { pageCallers, teamGate, type SignInCode, type SignInWait, type TeamState } from './team-gate.js'

const DANI: TeamPerson = { login: 'nitedani', id: 1, name: 'Dani' }
const SULEIMAN: TeamPerson = { login: 'suleimansh', id: 2, name: 'Suleiman' }
const JO: TeamPerson = { login: 'jo-dev', id: 3 }

/** A dashboard with Team mode's door, a team file of its own, GitHub played by `next`, and a clock the test moves. */
async function rig() {
  const dir = await mkdtemp(join(tmpdir(), 'team-'))
  await writeFile(join(dir, 'index.html'), '<!doctype html><title>OpenAgent</title>')
  const file = join(dir, 'team.json')
  let clock = 1_000_000
  let next: Poll = { state: 'pending' }
  let polls = 0
  let whoFails = false
  /** The accounts each teammate added, by their username, and why one of them cannot be deleted. */
  const added: Record<string, TeammateAccount[]> = {}
  const undeletable: string[] = []
  const app = {
    teammateAccounts: async (login: string) => added[login] ?? [],
    teammateRemoved: async (login: string) => {
      if (undeletable.length === 0) delete added[login]
      return undeletable
    },
  }
  const github: GitHubSignIn = {
    start: async () => ({ deviceCode: 'dev', userCode: 'K7QM-2XRD', verificationUri: 'https://github.com/login/device', expiresIn: 900, interval: 5 }),
    poll: async () => {
      polls++
      return next
    },
    // A token here is its person's username.
    who: async token => {
      if (whoFails) throw new Error('Could not read your GitHub account (502)')
      return [DANI, SULEIMAN, JO].find(person => person.login === token)!
    },
  }
  const routes: AnsweredRoute[] = [
    { path: '/_images', handle: (_req, res) => void res.writeHead(200).end('image') },
  ]
  const dashboard: Dashboard = await startDashboard(
    testDashboardOptions({ clientBundleDir: dir, team: teamGate(teamStore(file), github, app, () => clock), routes: async () => routes }),
  )
  const url = dashboard.url
  const call = async (path: string, init: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) => {
    const res = await fetch(`${url}${path}`, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: {
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...init.headers,
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
    const setCookie = res.headers.get('set-cookie') ?? undefined
    const text = await res.text()
    return { status: res.status, setCookie, json: (text.startsWith('{') ? JSON.parse(text) : text) as unknown }
  }
  /** Sign in as `person` from start to end: the code, one wait too early, the wait GitHub answers. */
  const signIn = async (person: TeamPerson, turnOn = false): Promise<{ wait: SignInWait; cookie?: string }> => {
    const code = (await call('/_team/sign-in', { body: { turnOn } })).json as SignInCode
    assert.equal(code.userCode, 'K7QM-2XRD')
    next = { state: 'done', token: person.login }
    clock += 5_000
    const answer = await call('/_team/sign-in/wait', { body: { id: code.id } })
    const cookie = answer.setCookie?.split(';')[0]
    return { wait: answer.json as SignInWait, ...(cookie ? { cookie } : {}) }
  }
  return {
    url,
    file,
    added,
    undeletable,
    call,
    signIn,
    polls: () => polls,
    tick: (ms: number) => void (clock += ms),
    now: () => clock,
    setNext: (poll: Poll) => void (next = poll),
    failWho: (fails: boolean) => void (whoFails = fails),
    close: async () => {
      await dashboard.close()
      await rm(dir, { recursive: true, force: true })
    },
  }
}

/** A call of the dashboard's own: refused 401 in Team mode without a sign-in, anything else past the door. */
const RPC = '/_rpc/onPreferences'

test('Team mode off: nobody signs in, and every call is let by as before', async () => {
  const r = await rig()
  try {
    assert.deepEqual((await r.call('/_team/me')).json, { on: false })
    assert.notEqual((await r.call(RPC, { body: [] })).status, 401)
    assert.equal((await r.call('/_images/a.png')).status, 200)
    assert.deepEqual((await r.call('/_team/sign-in', { body: {} })).json, { error: 'Team mode is off, so there is no need to sign in. Reload the page.' })
  } finally {
    await r.close()
  }
})

test('turning it on is signing in: the one who signs in owns it, and this browser is in', async () => {
  const r = await rig()
  try {
    const code = (await r.call('/_team/sign-in', { body: { turnOn: true } })).json as SignInCode
    // Asked again before GitHub's interval: told to wait, and GitHub is not asked.
    assert.deepEqual((await r.call('/_team/sign-in/wait', { body: { id: code.id } })).json, { state: 'pending', interval: 5 })
    assert.equal(r.polls(), 0)
    r.tick(5_000)
    r.setNext({ state: 'done', token: 'nitedani' })
    const done = await r.call('/_team/sign-in/wait', { body: { id: code.id } })
    assert.deepEqual(done.json, { state: 'done', person: DANI })
    assert.match(done.setCookie ?? '', /^openagent-session=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/)
    const team = await readTeam(r.file)
    assert.equal(team.on, true)
    assert.deepEqual(team.owner, DANI)
    assert.equal(team.sessions.length, 1)
    // The file keeps a hash of the key, never the key.
    assert.ok(!(await readFile(r.file, 'utf8')).includes(done.setCookie!.split(';')[0]!.split('=')[1]!))
    const cookie = done.setCookie!.split(';')[0]!
    assert.deepEqual((await r.call('/_team/me', { cookie })).json, { on: true, name: computerName(), owners: [DANI], person: DANI, owner: true, first: true, members: [] })
  } finally {
    await r.close()
  }
})

test('Team mode on: what the dashboard knows answers only a browser signed in, or this computer key', async () => {
  const r = await rig()
  try {
    const { cookie } = await r.signIn(DANI, true)
    assert.equal((await r.call(RPC, { body: [] })).status, 401)
    assert.notEqual((await r.call(RPC, { body: [], cookie: cookie! })).status, 401)
    assert.equal((await r.call(RPC, { body: [], cookie: 'openagent-session=made-up' })).status, 401)
    // The page itself is no secret: it shows the sign-in.
    assert.equal((await r.call('/')).status, 200)
    // A module's route answers those signed in.
    assert.equal((await r.call('/_images/a.png')).status, 401)
    assert.equal((await r.call('/_images/a.png', { cookie: cookie! })).status, 200)
    // Who is not signed in sees only that it is on, and whose it is.
    assert.deepEqual((await r.call('/_team/me')).json, { on: true, name: computerName(), owners: [DANI] })
    // A program of this computer's shows the file's key.
    const { localKey } = await readTeam(r.file)
    assert.notEqual((await r.call(RPC, { body: [], headers: { authorization: `Bearer ${localKey}` } })).status, 401)
    assert.equal((await r.call(RPC, { body: [], headers: { authorization: 'Bearer nope' } })).status, 401)
  } finally {
    await r.close()
  }
})

test('whom a page may be opened by: nobody named with Team mode off; with it on, the owner and everyone with a browser signed in, until its sign-in runs out', async () => {
  const r = await rig()
  try {
    const store = teamStore(r.file)
    assert.deepEqual(await pageCallers(store, r.now), [undefined])
    const owner = await r.signIn(DANI, true)
    await r.call('/_team/members/add', { body: { login: 'suleimansh' }, cookie: owner.cookie! })
    await r.call('/_team/members/add', { body: { login: 'jo-dev' }, cookie: owner.cookie! })
    // Added, and not signed in yet: no page of theirs to read ahead for.
    assert.deepEqual((await pageCallers(store, r.now)).map(caller => caller?.login), ['nitedani'])
    await r.signIn(SULEIMAN)
    assert.deepEqual(await pageCallers(store, r.now), [
      { login: 'nitedani', name: 'Dani', id: 1, owner: true, first: true, owners: ['nitedani'] },
      { login: 'suleimansh', name: 'Suleiman', id: 2, owner: false, owners: ['nitedani'] },
    ])
    // The owner stays: a program of this computer's calls as them.
    r.tick(40 * 24 * 60 * 60 * 1000)
    assert.deepEqual((await pageCallers(store, r.now)).map(caller => caller?.login), ['nitedani'])
  } finally {
    await r.close()
  }
})

test('GitHub said yes, then failed to say who they are: the next wait signs them in, on the token it gave once (#3206)', async () => {
  const r = await rig()
  try {
    const code = (await r.call('/_team/sign-in', { body: { turnOn: true } })).json as SignInCode
    const wait = () => r.call('/_team/sign-in/wait', { body: { id: code.id } })
    r.tick(5_000)
    r.setNext({ state: 'done', token: 'nitedani' })
    r.failWho(true)
    const failed = await wait()
    assert.deepEqual([failed.status, failed.json, failed.setCookie], [502, { error: 'Could not read your GitHub account (502)' }, undefined])
    // The code is used by now: GitHub, asked for it again, would refuse it.
    r.setNext({ state: 'ended', reason: 'The device_code provided is not valid.' })
    r.failWho(false)
    r.tick(5_000)
    const done = await wait()
    assert.deepEqual(done.json, { state: 'done', person: DANI })
    assert.ok(done.setCookie)
    assert.equal(r.polls(), 1)
  } finally {
    await r.close()
  }
})

test('only the people the owner added sign in; removed, they are out at once', async () => {
  const r = await rig()
  try {
    const owner = (await r.signIn(DANI, true)).cookie!
    assert.deepEqual((await r.signIn(JO)).wait, { state: 'not-member', login: 'jo-dev', owners: ['nitedani'] })
    assert.deepEqual((await r.call('/_team/members/add', { body: { login: '@SuleimanSh' }, cookie: owner })).json, { ok: true })
    assert.deepEqual((await r.call('/_team/members/add', { body: { login: 'suleimansh' }, cookie: owner })).json, { error: '@suleimansh is on the team already.' })
    assert.deepEqual((await r.call('/_team/members/add', { body: { login: 'not a login' }, cookie: owner })).json, { error: '"not a login" is not a valid GitHub username.' })
    const signed = await r.signIn(SULEIMAN)
    assert.deepEqual(signed.wait, { state: 'done', person: SULEIMAN })
    const member = signed.cookie!
    assert.notEqual((await r.call(RPC, { body: [], cookie: member })).status, 401)
    const me = (await r.call('/_team/me', { cookie: member })).json as Extract<TeamState, { on: true }>
    assert.deepEqual(me.person, SULEIMAN)
    assert.equal(me.members?.[0]?.login, 'suleimansh')
    // A member changes nothing of the team.
    assert.equal((await r.call('/_team/members/add', { body: { login: 'jo-dev' }, cookie: member })).status, 403)
    assert.equal((await r.call('/_team/off', { body: {}, cookie: member })).status, 403)
    await r.call('/_team/members/remove', { body: { login: 'suleimansh' }, cookie: owner })
    assert.equal((await r.call(RPC, { body: [], cookie: member })).status, 401)
  } finally {
    await r.close()
  }
})

test('an owner makes a teammate an owner, who then changes the team, and a member again; a member makes nobody one', async () => {
  const r = await rig()
  try {
    const first = (await r.signIn(DANI, true)).cookie!
    await r.call('/_team/members/add', { body: { login: 'suleimansh' }, cookie: first })
    await r.call('/_team/members/add', { body: { login: 'jo-dev' }, cookie: first })
    const suleiman = (await r.signIn(SULEIMAN)).cookie!
    const role = (login: string, owner: unknown, cookie: string) => r.call('/_team/members/role', { body: { login, owner }, cookie })
    const me = async (cookie: string) => (await r.call('/_team/me', { cookie })).json as Extract<TeamState, { on: true }>
    assert.deepEqual(await role('suleimansh', true, suleiman), { status: 403, setCookie: undefined, json: { error: 'Only @nitedani can change the team.' } })
    assert.deepEqual((await role('SuleimanSh', true, first)).json, { ok: true })
    const made = await me(suleiman)
    assert.deepEqual([made.owner, made.first, made.owners.map(o => o.login)], [true, undefined, ['nitedani', 'suleimansh']])
    assert.deepEqual(made.members?.map(m => [m.login, m.owner]), [['suleimansh', true], ['jo-dev', undefined]])
    // The owner made adds, removes and makes owners in turn.
    assert.deepEqual((await role('jo-dev', true, suleiman)).json, { ok: true })
    assert.deepEqual((await role('jo-dev', false, suleiman)).json, { ok: true })
    assert.deepEqual((await r.call('/_team/members/remove', { body: { login: 'jo-dev' }, cookie: suleiman })).json, { ok: true })
    assert.deepEqual((await role('jo-dev', true, suleiman)).json, { error: '@jo-dev is not on the team.' })
    assert.deepEqual((await role('suleimansh', 'yes', first)).json, { error: 'Say whether they are an owner.' })
    // A member again, they change nothing.
    assert.deepEqual((await role('suleimansh', false, first)).json, { ok: true })
    assert.equal((await me(suleiman)).owner, undefined)
    assert.equal((await role('suleimansh', true, suleiman)).status, 403)
  } finally {
    await r.close()
  }
})

test('someone removed takes the accounts they added with them, which an owner reads first; one that cannot be deleted is said, and they are out all the same (#3467)', async () => {
  const r = await rig()
  try {
    const owner = (await r.signIn(DANI, true)).cookie!
    await r.call('/_team/members/add', { body: { login: 'suleimansh' }, cookie: owner })
    const member = (await r.signIn(SULEIMAN)).cookie!
    r.added.suleimansh = [{ service: 'GitHub', name: '@suleiman-agent', shared: true }]
    const accounts = (cookie: string) => r.call('/_team/members/accounts', { body: { login: 'suleimansh' }, cookie })
    assert.deepEqual((await accounts(owner)).json, { accounts: [{ service: 'GitHub', name: '@suleiman-agent', shared: true }] })
    assert.equal((await accounts(member)).status, 403)
    const remove = () => r.call('/_team/members/remove', { body: { login: 'suleimansh' }, cookie: owner })
    r.undeletable.push('the disk is full')
    assert.deepEqual((await remove()).json, { error: '@suleimansh is off the team, but not every account they added could be deleted: the disk is full' })
    assert.equal((await r.call(RPC, { body: [], cookie: member })).status, 401)
    // Removing them again deletes what is left.
    r.undeletable.length = 0
    assert.deepEqual((await remove()).json, { ok: true })
    assert.deepEqual((await accounts(owner)).json, { accounts: [] })
    // The first owner stays, and so do their accounts.
    r.added.nitedani = [{ service: 'GitHub', name: '@dani-agent' }]
    await r.call('/_team/members/remove', { body: { login: 'nitedani' }, cookie: owner })
    assert.equal(r.added.nitedani.length, 1)
  } finally {
    await r.close()
  }
})

test('the first owner stays one, signed in, whatever another owner asks, and alone turns Team mode off; on again, whoever was an owner still is', async () => {
  const r = await rig()
  try {
    const first = (await r.signIn(DANI, true)).cookie!
    await r.call('/_team/members/add', { body: { login: 'suleimansh' }, cookie: first })
    await r.call('/_team/members/role', { body: { login: 'suleimansh', owner: true }, cookie: first })
    const suleiman = (await r.signIn(SULEIMAN)).cookie!
    const stays = { error: '@nitedani turned Team mode on, so they always stay an owner.' }
    assert.deepEqual((await r.call('/_team/members/remove', { body: { login: 'NiteDani' }, cookie: suleiman })).json, stays)
    assert.deepEqual((await r.call('/_team/members/role', { body: { login: 'nitedani', owner: false }, cookie: suleiman })).json, stays)
    assert.notEqual((await r.call(RPC, { body: [], cookie: first })).status, 401)
    const off = await r.call('/_team/off', { body: {}, cookie: suleiman })
    assert.deepEqual([off.status, off.json], [403, { error: 'Only @nitedani can turn Team mode off.' }])
    assert.deepEqual((await r.call('/_team/off', { body: {}, cookie: first })).json, { ok: true })
    // Suleiman turns it on: the first owner now, and Dani an owner still.
    await r.signIn(SULEIMAN, true)
    const team = await readTeam(r.file)
    assert.equal(team.owner?.login, 'suleimansh')
    assert.deepEqual(team.members.map(m => [m.login, m.owner, m.person]), [['nitedani', true, DANI]])
  } finally {
    await r.close()
  }
})

test('signed out, the browser is out; turned off, the dashboard is open again and the people added are kept', async () => {
  const r = await rig()
  try {
    const owner = (await r.signIn(DANI, true)).cookie!
    await r.call('/_team/members/add', { body: { login: 'suleimansh' }, cookie: owner })
    const member = (await r.signIn(SULEIMAN)).cookie!
    const out = await r.call('/_team/sign-out', { body: {}, cookie: member })
    assert.match(out.setCookie ?? '', /Max-Age=0/)
    assert.equal((await r.call(RPC, { body: [], cookie: member })).status, 401)
    assert.deepEqual((await r.call('/_team/off', { body: {}, cookie: owner })).json, { ok: true })
    assert.notEqual((await r.call(RPC, { body: [] })).status, 401)
    const team = await readTeam(r.file)
    assert.deepEqual([team.on, team.sessions.length, team.members.map(m => m.login)], [false, 0, ['nitedani', 'suleimansh']])
    assert.deepEqual(team.members.map(m => m.owner === true), [true, false], 'who was an owner stays one')
  } finally {
    await r.close()
  }
})

test('a code GitHub ended, or one that ran out, says so', async () => {
  const r = await rig()
  try {
    const code = (await r.call('/_team/sign-in', { body: { turnOn: true } })).json as SignInCode
    r.tick(5_000)
    r.setNext({ state: 'ended', reason: 'The sign-in was declined on GitHub.' })
    assert.deepEqual((await r.call('/_team/sign-in/wait', { body: { id: code.id } })).json, { state: 'ended', reason: 'The sign-in was declined on GitHub.' })
    assert.deepEqual((await r.call('/_team/sign-in/wait', { body: { id: code.id } })).json, { state: 'ended', reason: 'The code expired. Sign in again.' })
    assert.equal((await readTeam(r.file)).on, false)
  } finally {
    await r.close()
  }
})

test('a change from another site is refused', async () => {
  const r = await rig()
  try {
    assert.equal((await r.call('/_team/sign-in', { body: { turnOn: true }, headers: { origin: 'https://evil.example' } })).status, 403)
    // A rebound name (fetch cannot send another Host, so node's own request does).
    const status = await new Promise<number>((resolvePromise, rejectPromise) =>
      request(`${r.url}/_team/me`, { headers: { host: 'evil.example' } }, res => {
        res.resume()
        resolvePromise(res.statusCode ?? 0)
      })
        .on('error', rejectPromise)
        .end(),
    )
    assert.equal(status, 403)
  } finally {
    await r.close()
  }
})
