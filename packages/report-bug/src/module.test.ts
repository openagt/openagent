import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import reportBug from './module.js'

test('report-bug is a plugin kept per person, named as a person reads it', () => {
  assert.equal(reportBug.name, 'report-bug')
  assert.deepEqual([reportBug.plugin?.scope, reportBug.plugin?.label], ['person', 'Report a bug'])
})

test('uninstalling OpenAgent takes the plugin’s own folder off the computer, with what waited in it', async () => {
  const config = mkdtempSync(join(tmpdir(), 'report-bug-uninstall-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = config
  try {
    mkdirSync(join(config, 'openagent-report-bug', 'staged', 'a-report'), { recursive: true })
    writeFileSync(join(config, 'openagent-report-bug', 'staged', 'a-report', 'picture-1.png'), 'a picture')
    await reportBug.hooks['app.uninstall']?.remove?.()
    assert.equal(existsSync(join(config, 'openagent-report-bug')), false)
    // With nothing there, it has nothing to take off.
    await reportBug.hooks['app.uninstall']?.remove?.()
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    rmSync(config, { recursive: true, force: true })
  }
})
