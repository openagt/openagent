import '../../../scripts/only-by-test-node.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { browsersSignedIn, ghLogins, ghSignOut, ownLogins, type Asked, type OwnLoginsDeps } from './own-logins.js'

// The person's own logins on this computer, as their programs say them: scripted here, none of a real one is asked.

const temp = () => mkdtempSync(join(tmpdir(), 'openagent-own-'))
/** A config home of its own, where the safety file keeps what SSH answered. */
const home = () => ({ XDG_CONFIG_HOME: temp() })

/** Programs that answer as scripted, by `<command> <first argument>`; the rest are not on the computer. */
function programs(said: Record<string, Partial<NonNullable<Asked>>>, whose: OwnLoginsDeps['whose'] = async () => undefined): OwnLoginsDeps & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    whose,
    ask: async (command, args) => {
      const key = `${command} ${args[0]}${command === 'gh' ? ` ${args[1]}` : ''}`
      asked.push(key)
      return said[key] && { stdout: '', stderr: '', ...said[key] }
    },
  }
}

test("gh's accounts are the ones whose login works, or that GitHub could not be asked about; a revoked one is none", async () => {
  const status = `github.com
  ✓ Logged in to github.com account ann (keyring)
  - Active account: true

  X Failed to log in to github.com account old-ann (keyring)
  - The token in keyring is invalid.

  X Timeout trying to log in to github.com account ann-work (keyring)
`
  assert.deepEqual(await ghLogins(programs({ 'gh auth status': { stderr: status } })), ['ann', 'ann-work'])
  assert.deepEqual(await ghLogins(programs({ 'gh auth status': { stdout: '  ✓ Logged in to github.com as ann (oauth_token)' } })), ['ann'])
  assert.deepEqual(await ghLogins(programs({ 'gh auth status': { stderr: 'You are not logged into any GitHub hosts.' } })), [])
  assert.deepEqual(await ghLogins(programs({})), [], 'no gh here')
})

test('each place is said with whose login it is: gh, git and SSH', async () => {
  const deps = programs(
    {
      'gh auth status': { stdout: 'Logged in to github.com account ann (keyring)' },
      'git credential': { stdout: 'protocol=https\nhost=github.com\nusername=x\npassword=secret-of-git\n' },
      'gh auth token': { stdout: 'secret-of-gh\n' },
      'ssh -T': { stderr: "Hi ann-agent! You've successfully authenticated, but GitHub does not provide shell access.\n" },
    },
    async token => (token === 'secret-of-git' ? 'ann-work' : undefined),
  )
  const env = home()
  assert.deepEqual(await ownLogins({ ssh: true, env }, deps), [
    { place: 'gh', login: 'ann' },
    { place: 'git', login: 'ann-work' },
    { place: 'ssh', login: 'ann-agent' },
  ])
})

test("git answering with gh's own token is gh's login, said once; a token GitHub takes no more is none", async () => {
  const same = programs({ 'git credential': { stdout: 'username=ann\npassword=secret\n' }, 'gh auth token': { stdout: 'secret\n' } }, async () => 'ann')
  assert.deepEqual(await ownLogins({ ssh: false, env: home() }, same), [])
  const revoked = programs({ 'git credential': { stdout: 'username=ann\npassword=old\n' } })
  assert.deepEqual(await ownLogins({ ssh: false, env: home() }, revoked), [])
})

test('with GitHub not reached, what git keeps is still said: by the name beside it, or by none', async () => {
  const offline = async () => Promise.reject(new Error('fetch failed'))
  const env = home()
  assert.deepEqual(await ownLogins({ ssh: false, env }, programs({ 'git credential': { stdout: 'username=ann\npassword=secret\n' } }, offline)), [{ place: 'git', login: 'ann' }])
  assert.deepEqual(await ownLogins({ ssh: false, env }, programs({ 'git credential': { stdout: 'password=secret\n' } }, offline)), [{ place: 'git' }])
})

test('SSH is asked only when told to: what it answered stands, in the safety file, until it is asked again', async () => {
  const env = home()
  const greeted = programs({ 'ssh -T': { stderr: "Hi ann! You've successfully authenticated\n" } })
  assert.deepEqual(await ownLogins({ ssh: true, env }, greeted), [{ place: 'ssh', login: 'ann' }])
  const later = programs({ 'ssh -T': { stderr: 'git@github.com: Permission denied (publickey).\n' } })
  assert.deepEqual(await ownLogins({ ssh: false, env }, later), [{ place: 'ssh', login: 'ann' }])
  assert.ok(!later.asked.includes('ssh -T'))
  assert.deepEqual(await ownLogins({ ssh: true, env }, later), [])
  assert.deepEqual(await ownLogins({ ssh: false, env }, later), [])
})

test('a browser is signed in while its GitHub session cookie has not ended, whichever of its profiles holds it', () => {
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: new (path: string) => { exec(sql: string): void } }
  const folder = temp()
  const cookies = (file: string, sql: string) => {
    mkdirSync(dirname(join(folder, file)), { recursive: true })
    const db = new DatabaseSync(join(folder, file))
    db.exec(sql)
    return db
  }
  const chrome = (rows: string) => `CREATE TABLE cookies (host_key TEXT, name TEXT, expires_utc INTEGER); INSERT INTO cookies VALUES ${rows}`
  const firefox = (rows: string) => `CREATE TABLE moz_cookies (host TEXT, name TEXT, expiry INTEGER); INSERT INTO moz_cookies VALUES ${rows}`
  const later = Date.now() + 86_400_000
  const inChrome = (ms: number) => `${BigInt(ms + 11_644_473_600_000) * 1000n}`
  assert.deepEqual(browsersSignedIn(folder), [])
  cookies('.config/google-chrome/Default/Cookies', chrome(`('github.com', 'logged_in', ${inChrome(later)}), ('example.com', 'user_session', ${inChrome(later)})`))
  // The browser runs: it holds its file all along.
  cookies('.config/google-chrome/Profile 2/Network/Cookies', chrome(`('github.com', 'user_session', ${inChrome(later)})`)).exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE')
  cookies('.config/chromium/Default/Cookies', chrome(`('github.com', 'user_session', ${inChrome(Date.now() - 1000)})`))
  cookies('.mozilla/firefox/a.default/cookies.sqlite', firefox(`('github.com', 'user_session', ${Math.floor(later / 1000)})`))
  mkdirSync(join(folder, '.config/microsoft-edge/Default'), { recursive: true })
  writeFileSync(join(folder, '.config/microsoft-edge/Default/Cookies'), 'no database')
  assert.deepEqual(browsersSignedIn(folder), ['Chrome', 'Firefox'])
  cookies('Library/Application Support/Firefox/Profiles/b.default/cookies.sqlite', firefox(`('github.com', 'user_session', ${later})`))
  assert.deepEqual(browsersSignedIn(folder), ['Chrome', 'Firefox'])
})

test("`gh` is signed out of the one account named, as it keeps it, and said to have failed while it still keeps it", async () => {
  let kept = ['ann', 'ann-work']
  const signedOut: string[] = []
  const gh = (fails = false): Pick<OwnLoginsDeps, 'ask'> => ({
    ask: async (_command, args) => {
      if (args[1] === 'status') return { stdout: '', stderr: kept.map(login => `  ✓ Logged in to github.com account ${login} (keyring)`).join('\n') }
      signedOut.push(args.join(' '))
      if (!fails) kept = kept.filter(login => login !== args[5])
      return { stdout: '', stderr: fails ? 'X Failed to log out\nX Failed to revoke the token\n' : '' }
    },
  })
  await ghSignOut('Ann', gh())
  assert.deepEqual([kept, signedOut], [['ann-work'], ['auth logout --hostname github.com --user ann']])
  await assert.rejects(ghSignOut('ann', gh()), { message: '`gh` is not signed in to @ann on this computer.' })
  await assert.rejects(ghSignOut('ann-work', gh(true)), { message: 'X Failed to revoke the token' })
  assert.deepEqual(kept, ['ann-work'])
})
