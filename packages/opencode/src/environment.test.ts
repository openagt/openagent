import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { opencodeEnvironment } from './environment.js'

const all = { memory: true, connectors: true, skills: true }

test("with nothing off, OpenCode runs in the person's own setup, the skills of the session beside theirs", async () => {
  const env = { HOME: '/home/p', KEEP: 'yes' }
  assert.deepEqual(await opencodeEnvironment(env, { cwd: '/ws', personal: all }), env)
  const own = { ...env, OPENCODE_CONFIG_CONTENT: '{"model":"a/b","skills":["/mine"]}' }
  const given = await opencodeEnvironment(own, { cwd: '/ws', skillsFolder: '/given', personal: all })
  assert.deepEqual(JSON.parse(given['OPENCODE_CONFIG_CONTENT']!), { model: 'a/b', skills: ['/mine', '/given/.agents/skills'] })
})

test("skills off: an empty settings folder in place of the person's, and the project's own skills named apart", async () => {
  const state = await mkdtemp(join(tmpdir(), 'opencode-env-'))
  try {
    const env = await opencodeEnvironment({ HOME: '/home/p', XDG_STATE_HOME: state }, { cwd: '/ws', skillsFolder: '/given', personal: { ...all, skills: false } })
    assert.deepEqual(await readdir(env['OPENCODE_CONFIG_DIR']!), ['AGENTS.md'])
    assert.ok(env['OPENCODE_CONFIG_DIR']!.startsWith(state))
    assert.equal(env['OPENCODE_DISABLE_CLAUDE_CODE_SKILLS'], '1')
    assert.deepEqual(JSON.parse(env['OPENCODE_CONFIG_CONTENT']!), { skills: ['/ws/.claude/skills', '/given/.agents/skills'] })
    assert.equal(env['HOME'], '/home/p', 'its logins and its conversations stay where they are')
  } finally {
    await rm(state, { recursive: true, force: true })
  }
})

test("memory off: OpenCode's notes on the person are left out, beside the flags they set", async () => {
  assert.equal((await opencodeEnvironment({}, { cwd: '/ws', personal: { ...all, memory: false } }))['OPENCODE_FLAGS'], '-home_memory')
  assert.equal((await opencodeEnvironment({ OPENCODE_FLAGS: 'x' }, { cwd: '/ws', personal: { ...all, memory: false } }))['OPENCODE_FLAGS'], 'x,-home_memory')
})

test('asking first: every tool is asked for, after the rules the person set, and none is taken away', async () => {
  const env = await opencodeEnvironment({ OPENCODE_CONFIG_CONTENT: '{"permissions":[{"action":"shell","resource":"*","effect":"allow"}]}' }, { cwd: '/ws', personal: all, asksFirst: true })
  assert.deepEqual(JSON.parse(env['OPENCODE_CONFIG_CONTENT']!), { permissions: [{ action: 'shell', resource: '*', effect: 'allow' }, { action: '*', resource: '*', effect: 'ask' }] })
})
