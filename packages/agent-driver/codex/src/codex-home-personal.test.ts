import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { accountEnv, accountFolder, accountHome } from './codex-accounts.js'
import { defaultCodexHome, inCodexHome, PERSONAL_CODEX_HOME_ENV, personalCodexHome } from './codex-home.js'

// The person's own Codex home, also as an agent in a home of this package's sees it: its commands
// run with that home for `CODEX_HOME`, and OpenAgent's code they run must never link that home's
// conversations to themselves.

const ADDED = { name: 'Work', login: 'work' }

async function inDir(body: (env: NodeJS.ProcessEnv, dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'codex-home-personal-'))
  try {
    const env = { HOME: join(dir, 'home') }
    await mkdir(join(dir, 'home', '.codex', 'sessions'), { recursive: true })
    await mkdir(accountFolder(ADDED, env), { recursive: true })
    await writeFile(join(accountFolder(ADDED, env), 'auth.json'), '{}')
    await body(env, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("a turn on an added account hands on the person's own home, and what its agent runs links nothing to itself", () =>
  inDir(async env => {
    const own = join(env['HOME']!, '.codex')
    const turn = await accountEnv(ADDED, env, true, personalCodexHome(env))
    const home = join(accountFolder(ADDED, env), 'home')
    assert.equal(turn['CODEX_HOME'], home)
    assert.equal(turn[PERSONAL_CODEX_HOME_ENV], own)
    assert.equal(await readlink(join(home, 'sessions')), join(own, 'sessions'))

    // An agent on the account runs OpenAgent's code, which takes a turn's environment on the account again.
    assert.equal(personalCodexHome(turn), own)
    await accountEnv(ADDED, turn, true, personalCodexHome(turn))
    assert.equal(await readlink(join(home, 'sessions')), join(own, 'sessions'))
  }))

test('a home of this package is never taken for the person’s, even when nothing handed theirs on', () =>
  inDir(async env => {
    const own = join(env['HOME']!, '.codex')
    assert.equal(personalCodexHome({ ...env, CODEX_HOME: defaultCodexHome(env) }), own)
    assert.equal(personalCodexHome({ ...env, CODEX_HOME: join(accountFolder(ADDED, env), 'home') }), own)
    assert.equal(personalCodexHome(inCodexHome(defaultCodexHome(env), { ...env, CODEX_HOME: '/their/codex' })), '/their/codex')
  }))

test('an account home is never linked to itself', () =>
  inDir(async (env, dir) => {
    const home = join(accountFolder(ADDED, env), 'home')
    await mkdir(home, { recursive: true })
    await symlink(join(dir, 'elsewhere'), join(home, 'sessions'))
    await accountHome(accountFolder(ADDED, env), home, true)
    assert.equal(await readlink(join(home, 'sessions')), join(dir, 'elsewhere'))
  }))
