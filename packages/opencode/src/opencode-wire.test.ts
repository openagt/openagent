import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AcpDriver } from '@openagt/agent-driver-acp'
import { OPENCODE } from './acp-agent.js'

// The `opencode` on this computer still opens a conversation over ACP and lists its models as the
// driver reads them. No model is asked, and no login is needed: OpenCode has free models. It runs
// the real `opencode`, in a home of its own, so only with `OPENAGENT_NETWORK_TESTS=1`, and where
// `opencode` is installed.

const wanted = process.env['OPENAGENT_NETWORK_TESTS'] === '1'
/** What the real `opencode` is started with: the test runner's stand-in hands it on. */
const REAL: NodeJS.ProcessEnv = { ...process.env, OPENAGENT_TEST_REAL_AGENT: '1' }
const installed = wanted && spawnSync('opencode', ['--version'], { encoding: 'utf8', env: REAL }).status === 0
const skip = !wanted ? 'starts the real `opencode`: OPENAGENT_NETWORK_TESTS=1' : installed ? false : 'no `opencode` on PATH: its wire test did not run'

test('the installed opencode still lists its models over ACP', { skip }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'opencode-wire-'))
  try {
    const models = await new AcpDriver(OPENCODE, { env: { PATH: REAL['PATH'], HOME: home, OPENAGENT_TEST_REAL_AGENT: '1' } }).listModels()
    assert.ok(models.length > 0)
    assert.equal(models.filter(model => model.recommended).length, 1)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
