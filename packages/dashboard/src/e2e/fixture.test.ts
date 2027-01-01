import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { git, makeFixtureRepo, nobodysEnv } from './fixture.js'

test('the environment of the demo has no login and no name of whoever runs it, and keeps the rest', () => {
  const kept = { PATH: '/bin', HOME: '/home/ada', LANG: 'C', GIT_EDITOR: 'true', CI: 'true' }
  const somebodys = {
    OPENAGENT_HOME: '/x',
    OPENAGENT_SESSION_ID: 'a',
    CLAUDE_CONFIG_DIR: '/x',
    CLAUDE_CODE_OAUTH_TOKEN: 't',
    ANTHROPIC_API_KEY: 'k',
    CODEX_HOME: '/x',
    OPENAI_API_KEY: 'k',
    GH_TOKEN: 't',
    GH_CONFIG_DIR: '/x',
    GITHUB_TOKEN: 't',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'user.name',
    GIT_CONFIG_VALUE_0: 'Ada',
    GIT_AUTHOR_NAME: 'Ada',
    GIT_COMMITTER_EMAIL: 'ada@example.invalid',
  }
  assert.deepEqual(nobodysEnv({ ...kept, ...somebodys }), kept)
})

test("a fixture's commit is its own user's, also where the environment names somebody else", async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'fixture-'))
  const named = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.invalid' }
  const before = Object.fromEntries(Object.keys(named).map(name => [name, process.env[name]]))
  try {
    Object.assign(process.env, named)
    await makeFixtureRepo(cwd, {}, { user: { name: 'Demo', email: 'demo@example.invalid' } })
    assert.equal((await git(cwd, 'log', '--format=%an <%ae>, %cn <%ce>')).trim(), 'Demo <demo@example.invalid>, Demo <demo@example.invalid>')
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await rm(cwd, { recursive: true, force: true })
  }
})
