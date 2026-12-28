import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { DISTRIBUTION_ENV } from '@openagt/hooks'
import { loadHooks } from '../distribution-hooks.js'
import { handDownDistribution } from './distribution.js'

const DEMO = fileURLToPath(new URL('../e2e/distribution.js', import.meta.url))

test("the distribution handed down is the file of the command's own distribution, in place of one the process inherited", () => {
  const env: NodeJS.ProcessEnv = { [DISTRIBUTION_ENV]: '/a/run/before/distribution.js' }
  handDownDistribution(env, '/dashboard/dist/distribution.js')
  assert.equal(env[DISTRIBUTION_ENV], '/dashboard/dist/distribution.js')
})

test("the dashboard runs the modules of the distribution handed down; with none, it runs none", async () => {
  const hooks = await loadHooks({ [DISTRIBUTION_ENV]: DEMO })
  assert.deepEqual(hooks.modules.map(module => module.name), [
    'projects',
    'git-branches',
    'github',
    'skills',
    // The plugins, ask, notifications-browser and discover on until a person switches them off: those kept per computer or per person first.
    'notifications-command',
    'notifications-browser',
    'discover',
    'report-bug',
    'ui-renderer-mermaid',
    'usage-limit',
    'ask',
    'logs',
    'tickets',
    'designs',
    'browser',
    'scheduled-agents',
    'discord',
    'github-auto-reply',
    'sessions',
  ])
  await assert.rejects(loadHooks({}), /none was handed to it \(OPENAGENT_DISTRIBUTION\)/)
})
