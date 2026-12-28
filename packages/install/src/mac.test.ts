import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dashboardPlist } from './mac.js'

/** The property list is read by a Mac's `plutil`. */
const onMac = { skip: process.platform !== 'darwin' }

test('the launch agent is a property list macOS reads', onMac, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'install-plist-'))
  try {
    const file = join(dir, 'agent.plist')
    await writeFile(file, dashboardPlist({ node: '/usr/local/bin/node', dashboard: '/x/a & b/<bin>.js', home: '/Users/x', vars: { PATH: '/usr/bin:/bin' }, log: '/Users/x/Library/Logs/OpenAgent/dashboard.log' }))
    execFileSync('plutil', ['-lint', file])
    const agent = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }))
    assert.deepEqual(agent.ProgramArguments, ['/usr/local/bin/node', '/x/a & b/<bin>.js'])
    assert.deepEqual(agent.KeepAlive, { SuccessfulExit: false })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
