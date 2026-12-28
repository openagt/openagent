import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { ADDRESS_PLIST, macAddressRemoval, macAddressScript } from './needs.js'

test("a Mac is given the VM's address by a launch daemon of the system's, at each of its starts and now; the uninstall takes both off", () => {
  const script = macAddressScript()
  assert.equal(ADDRESS_PLIST, '/Library/LaunchDaemons/build.openagent.vm-address.plist')
  assert.match(script, /<key>Label<\/key>\s*<string>build\.openagent\.vm-address<\/string>/)
  assert.match(script, /<string>\/sbin\/ifconfig<\/string>\s*<string>lo0<\/string>\s*<string>alias<\/string>\s*<string>127\.42\.0\.0<\/string>\s*<string>up<\/string>/)
  assert.match(script, /<key>RunAtLoad<\/key>\s*<true\/>/)
  assert.match(script, /^launchctl bootstrap system \/Library\/LaunchDaemons\/build\.openagent\.vm-address\.plist$/m)
  assert.match(script, /^\/sbin\/ifconfig lo0 alias 127\.42\.0\.0 up$/m)
  assert.deepEqual(macAddressRemoval().trim().split('\n'), [
    'launchctl bootout system/build.openagent.vm-address 2>/dev/null || true',
    '/sbin/ifconfig lo0 -alias 127.42.0.0 2>/dev/null || true',
    'rm -f /Library/LaunchDaemons/build.openagent.vm-address.plist',
  ])
})
