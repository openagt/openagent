import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { EFFORT_DESCRIPTIONS } from './claude-code-models.js'

// What Claude Code says of each effort level is copied from its `/effort help`, which runs no model.
// This compares the copy with the `claude` on this computer, so a CLI that words a level anew, or
// adds one, fails here. It starts the real `claude`, as claude-code-wire.test.ts does.

const REAL = { OPENAGENT_TEST_REAL_AGENT: '1' }
const asked = process.env['OPENAGENT_NETWORK_TESTS'] === '1'
const installed = asked && spawnSync('claude', ['--version'], { encoding: 'utf8', env: { ...process.env, ...REAL } }).status === 0
const skip = !asked ? 'starts the real `claude`: OPENAGENT_NETWORK_TESTS=1' : installed ? false : 'no `claude` on PATH: the wire test of the effort levels did not run'

test("the effort levels' descriptions are the installed claude's own, word for word", { skip, timeout: 60_000 }, () => {
  const home = mkdtempSync(join(tmpdir(), 'claude-effort-wire-'))
  try {
    const env = { ...REAL, PATH: process.env['PATH'], HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ANTHROPIC_API_KEY: 'sk-ant-wire-test', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_TELEMETRY: '1' }
    const { stdout, stderr } = spawnSync('claude', ['-p', '/effort help'], { cwd: home, encoding: 'utf8', env, timeout: 45_000 })
    // Its "Effort levels" list, a line each; `auto` is no level but the lack of one.
    const list = /^Effort levels:\n((?:- .+\n?)+)/m.exec(stdout)?.[1]
    assert.ok(list !== undefined, `no list of effort levels: ${stdout}${stderr}`)
    const said = Object.fromEntries([...list.matchAll(/^- (\w+): (.+)$/gm)].map(([, level, words]) => [level!, words!]))
    delete said['auto']
    assert.deepEqual(EFFORT_DESCRIPTIONS, said)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
