import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accountLogins, readTeamPicks, changeTeamPicks, runsAccount } from './accounts.js'
import type { GhRunner } from './gh.js'
import type { JobFiles } from './job.js'
import { githubSignIn } from './sign-in.js'

// The sign-in that is the person's account here too: gh's login played by files, as it leaves them.

/** The sign-in on folders of its own: `says` is whose login GitHub says it is. */
function rig(opts: { gh?: boolean; holdsMs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sign-in-'))
  const root = join(dir, 'accounts')
  const picks = join(dir, 'picks.json')
  const state = { says: 'brillout\t7\tRom', changed: 0 }
  const gh: GhRunner = async args => {
    if (args[0] === '--version') {
      if (opts.gh === false) throw new Error('spawn gh ENOENT')
      return 'gh version 2'
    }
    return state.says
  }
  const files = (id: string): JobFiles => ({ log: join(dir, `${id}.log`), pid: join(dir, `${id}.pid`), exit: join(dir, `${id}.exit`) })
  const signIn = githubSignIn({
    root: () => root,
    picks: () => picks,
    gh,
    files,
    login: async (_root, at, at2) => {
      mkdirSync(at, { recursive: true })
      writeFileSync(at2.log, 'one-time code: ABCD-1234')
      // A process of its own stands in for a gh that waits.
      const waits = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
      waits.unref()
      writeFileSync(at2.pid, String(waits.pid))
      return { code: 'ABCD-1234', url: 'https://github.com/login/device' }
    },
    changed: () => void state.changed++,
    ...(opts.holdsMs !== undefined ? { holdsMs: opts.holdsMs } : {}),
  })
  /** GitHub said yes: gh left its login, and ended. */
  const yes = (id: string): void => {
    writeFileSync(join(root, `.signing-in-${id}`, 'hosts.yml'), 'github.com:\n  oauth_token: gho_secret\n')
    writeFileSync(files(id).exit, '0')
  }
  const no = (id: string, words: string): void => {
    writeFileSync(files(id).log, words)
    writeFileSync(files(id).exit, '1')
  }
  return { dir, root, picks, state, files, signIn, yes, no, clean: () => rmSync(dir, { recursive: true, force: true }) }
}

test('kept, the login is the account of whoever GitHub says it is, theirs alone; until then it is no account', async () => {
  const r = rig()
  try {
    const code = await r.signIn.start()
    assert.deepEqual([code?.userCode, code?.verificationUri, code?.expiresIn], ['ABCD-1234', 'https://github.com/login/device', 900])
    assert.deepEqual(await r.signIn.poll(code!.id), { state: 'pending' })
    r.yes(code!.id)
    assert.deepEqual(accountLogins(r.root), [], 'GitHub said yes, and nobody decided yet')
    assert.deepEqual(await r.signIn.poll(code!.id), { state: 'done', person: { login: 'brillout', id: 7, name: 'Rom', avatar: 'https://avatars.githubusercontent.com/u/7' } })
    await r.signIn.keep(code!.id, 'suleimansh')
    assert.deepEqual(accountLogins(r.root), ['brillout'])
    assert.deepEqual(readTeamPicks(r.picks).owners, { brillout: 'brillout' })
    assert.deepEqual(JSON.parse(readFileSync(join(r.root, 'brillout', 'account.json'), 'utf8')), { login: 'brillout', id: 7, name: 'Rom' })
    assert.deepEqual([r.state.changed, readdirSync(r.root), existsSync(r.files(code!.id).log)], [1, ['brillout'], false])
    assert.deepEqual(await r.signIn.poll(code!.id), { state: 'ended', reason: 'The code ran out. Start again.' })
  } finally {
    r.clean()
  }
})

test("an account with nobody's name on it is the team owner's: theirs stays shared when they sign in, a teammate's is shared no more", async () => {
  for (const [teamOwner, shared] of [
    ['brillout', ['brillout']],
    ['suleimansh', []],
  ] as const) {
    const r = rig()
    try {
      changeTeamPicks(team => ({ ...team, owners: {}, shared: ['brillout'] }), r.picks)
      assert.equal(runsAccount([{ login: 'brillout', ok: true }], r.picks), 'brillout')
      const code = await r.signIn.start()
      r.yes(code!.id)
      await r.signIn.poll(code!.id)
      await r.signIn.keep(code!.id, teamOwner)
      assert.deepEqual([readTeamPicks(r.picks).owners, readTeamPicks(r.picks).shared], [{ brillout: 'brillout' }, shared])
      // The machine's account when it is the owner's: a teammate's is no longer what work with no person behind it uses.
      assert.equal(runsAccount([{ login: 'brillout', ok: true }], r.picks), teamOwner === 'brillout' ? 'brillout' : undefined)
    } finally {
      r.clean()
    }
  }
})

test('an account of that name someone else had added becomes the person\'s, and is shared no more; their own stays shared as they left it', async () => {
  const r = rig()
  const again = async (): Promise<void> => {
    const code = await r.signIn.start()
    r.yes(code!.id)
    await r.signIn.poll(code!.id)
    await r.signIn.keep(code!.id, 'suleimansh')
  }
  try {
    changeTeamPicks(team => ({ ...team, owners: { brillout: 'suleimansh' }, shared: ['brillout', 'other'] }), r.picks)
    await again()
    assert.deepEqual([readTeamPicks(r.picks).owners, readTeamPicks(r.picks).shared], [{ brillout: 'brillout' }, ['other']])
    changeTeamPicks(team => ({ ...team, shared: ['brillout'] }), r.picks)
    await again()
    assert.deepEqual(readTeamPicks(r.picks).shared, ['brillout'])
  } finally {
    r.clean()
  }
})

test('dropped, refused by GitHub, or run out, nothing of it stays, the login least of all', async () => {
  const r = rig({ holdsMs: 60 })
  try {
    const dropped = await r.signIn.start()
    r.yes(dropped!.id)
    await r.signIn.poll(dropped!.id)
    await r.signIn.drop(dropped!.id)
    assert.deepEqual(readdirSync(r.root), [])

    const refused = await r.signIn.start()
    r.no(refused!.id, 'authorization denied')
    assert.deepEqual(await r.signIn.poll(refused!.id), { state: 'ended', reason: 'authorization denied' })
    assert.deepEqual(readdirSync(r.root), [])

    // The page was closed after GitHub's yes: nobody asks again.
    const left = await r.signIn.start()
    r.yes(left!.id)
    await new Promise(resolve => setTimeout(resolve, 120))
    assert.deepEqual(readdirSync(r.root), [])
    await assert.rejects(r.signIn.keep(left!.id, 'suleimansh'), /has not said whose login this is/)
    assert.deepEqual(accountLogins(r.root), [])
  } finally {
    r.clean()
  }
})

test('what a process that ended left behind goes when the next one starts a sign-in', async () => {
  const r = rig()
  try {
    mkdirSync(join(r.root, '.signing-in-old'), { recursive: true })
    writeFileSync(join(r.root, '.signing-in-old', 'hosts.yml'), 'gho_secret')
    const code = await r.signIn.start()
    assert.deepEqual(readdirSync(r.root), [`.signing-in-${code!.id}`])
    await r.signIn.drop(code!.id)
  } finally {
    r.clean()
  }
})

test('with no gh here, or too many under way, none is started', async () => {
  const none = rig({ gh: false })
  const many = rig()
  try {
    assert.equal(await none.signIn.here(), false)
    assert.equal(await none.signIn.start(), undefined)
    const started = await Promise.all(Array.from({ length: 20 }, () => many.signIn.start()))
    assert.ok(started.every(one => one !== undefined))
    assert.equal(await many.signIn.start(), undefined)
    for (const one of started) await many.signIn.drop(one!.id)
    assert.ok(await many.signIn.start())
  } finally {
    none.clean()
    many.clean()
  }
})
