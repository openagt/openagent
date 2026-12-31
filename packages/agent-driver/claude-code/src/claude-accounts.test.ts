import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { accountEnv, accountFolder, linkShared, PERSONAL_CLAUDE_DIR_ENV, personalClaudeDir } from './claude-accounts.js'

// The person's own Claude folder, also as an agent on an added account sees it: its commands run
// with the account's folder for `CLAUDE_CONFIG_DIR`, and OpenAgent's code they run (a script
// trying the dashboard on this computer's data) must never link that folder's conversations to
// themselves. A loop there, and Claude Code drops what every conversation on the account says.

const ADDED = { name: 'Work', login: 'acct-000000000000a0b1' }

async function inDir(body: (env: NodeJS.ProcessEnv, dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'claude-accounts-'))
  try {
    const env = { HOME: join(dir, 'home') }
    await mkdir(join(dir, 'home', '.claude', 'projects', '-work'), { recursive: true })
    await writeFile(join(dir, 'home', '.claude', 'projects', '-work', 'conversation.jsonl'), '{}\n')
    await body(env, dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("a turn on an added account hands on the person's own folder, and what its agent runs links nothing to itself", () =>
  inDir(async env => {
    const own = join(env['HOME']!, '.claude')
    const folder = accountFolder(ADDED, env)
    const turn = accountEnv(ADDED, env)
    assert.equal(turn['CLAUDE_CONFIG_DIR'], folder)
    assert.equal(turn[PERSONAL_CLAUDE_DIR_ENV], own)
    assert.equal(await readlink(join(folder, 'projects')), join(own, 'projects'))

    // An agent on the account runs OpenAgent's code, which takes a turn's environment on the account again.
    assert.equal(personalClaudeDir(turn), own)
    accountEnv(ADDED, turn)
    assert.equal(await readlink(join(folder, 'projects')), join(own, 'projects'))
    assert.deepEqual(await readdir(join(folder, 'projects')), ['-work'], 'the conversations are there through the link')
  }))

test("a turn on an added account has the person's rules too", () =>
  inDir(async env => {
    const rules = join(env['HOME']!, '.claude', 'rules')
    await mkdir(rules)
    accountEnv(ADDED, env)
    assert.equal(await readlink(join(accountFolder(ADDED, env), 'rules')), rules)
  }))

test("a conversation goes on under another account only where the person added one: with none added, Claude Code's own check stays", () =>
  inDir(async env => {
    const own = { name: 'You' }
    assert.equal(accountEnv(own, env)['CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG'], undefined)
    assert.equal(accountEnv(ADDED, env)['CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG'], '1')
    // The person's own login takes over from the added account as well.
    assert.equal(accountEnv(own, env)['CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG'], '1')
  }))

test('an agent started before the folder was handed on still never takes the account folder for the person', () =>
  inDir(async env => {
    const own = join(env['HOME']!, '.claude')
    const folder = accountFolder(ADDED, env)
    accountEnv(ADDED, env)
    const agent = { HOME: env['HOME'], CLAUDE_CONFIG_DIR: folder }
    assert.equal(personalClaudeDir(agent), own)
    accountEnv(ADDED, agent)
    assert.equal(await readlink(join(folder, 'projects')), join(own, 'projects'))
  }))

test("the person's own folder somewhere of their choosing stays theirs under a turn on an account", () =>
  inDir(async (env, dir) => {
    const own = join(dir, 'their-claude')
    await mkdir(join(own, 'projects'), { recursive: true })
    const theirs = { ...env, CLAUDE_CONFIG_DIR: own }
    const turn = accountEnv(ADDED, theirs)
    assert.equal(personalClaudeDir(turn), own)
    accountEnv(ADDED, turn)
    assert.equal(await readlink(join(accountFolder(ADDED, env), 'projects')), join(own, 'projects'))
  }))

test('a folder is never linked to itself', () =>
  inDir(async (_env, dir) => {
    const folder = join(dir, 'folder')
    await mkdir(folder, { recursive: true })
    await symlink(join(dir, 'elsewhere'), join(folder, 'projects'))
    linkShared(folder, folder)
    assert.equal(await readlink(join(folder, 'projects')), join(dir, 'elsewhere'))
  }))
