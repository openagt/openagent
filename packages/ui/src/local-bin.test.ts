import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { withLocalBins } from './local-bin.js'

test('~/.local/bin and ~/.opencode/bin go on the PATH once each, last', () => {
  const env: NodeJS.ProcessEnv = { HOME: '/home/p', PATH: '/usr/bin:/bin' }
  withLocalBins(env)
  assert.equal(env['PATH'], '/usr/bin:/bin:/home/p/.local/bin:/home/p/.opencode/bin')
  withLocalBins(env)
  assert.equal(env['PATH'], '/usr/bin:/bin:/home/p/.local/bin:/home/p/.opencode/bin')
  const one: NodeJS.ProcessEnv = { HOME: '/home/p', PATH: '/home/p/.local/bin:/bin' }
  withLocalBins(one)
  assert.equal(one['PATH'], '/home/p/.local/bin:/bin:/home/p/.opencode/bin')
  const empty: NodeJS.ProcessEnv = { HOME: '/home/p' }
  withLocalBins(empty)
  assert.equal(empty['PATH'], '/home/p/.local/bin:/home/p/.opencode/bin')
})
