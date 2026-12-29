import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DISTRIBUTION_ENV } from '@openagt/plugins'
import { distributionApp } from '../distribution-app.js'
import { handDownDistribution } from './distribution.js'

test("the distribution handed down is the file of the command's own distribution, in place of one the process inherited", () => {
  const env: NodeJS.ProcessEnv = { [DISTRIBUTION_ENV]: '/a/run/before/distribution.js' }
  handDownDistribution(env, '/dashboard/dist/distribution.js')
  assert.equal(env[DISTRIBUTION_ENV], '/dashboard/dist/distribution.js')
})

test("the dashboard runs the modules of the distribution handed down, in its order; with none, it runs none", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openagent-distribution-'))
  try {
    const file = join(dir, 'distribution.mjs')
    await writeFile(file, "export default ['tasks', 'notes'].map(name => ({ module: { name } }))\n")
    const { plugins } = await distributionApp({ [DISTRIBUTION_ENV]: file })
    assert.deepEqual(plugins.modules.map(module => module.name), ['tasks', 'notes'])
    await assert.rejects(distributionApp({}), /none was handed to it \(OPENAGENT_DISTRIBUTION\)/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
