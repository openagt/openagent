import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { vmPlist, vmUnit } from './service.js'

const program = { command: ['/home/me/.openagent-vm/lima/bin/limactl', '--tty=false', 'start', '--foreground', 'openagent'], env: { LIMA_HOME: '/home/me/.openagent-vm/vm' }, log: '/home/me/.openagent-vm/vm.log' } as const

test('the VM starts at login, again when it ends by itself, and has three minutes to stop well, the stop told to Lima alone', () => {
  const unit = vmUnit(program)
  assert.match(unit, /^ExecStart="\/home\/me\/\.openagent-vm\/lima\/bin\/limactl" "--tty=false" "start" "--foreground" "openagent"$/m)
  assert.match(unit, /^Environment="LIMA_HOME=\/home\/me\/\.openagent-vm\/vm"$/m)
  assert.match(unit, /^Restart=on-failure$/m)
  assert.match(unit, /^KillMode=mixed$/m)
  assert.match(unit, /^TimeoutStopSec=180$/m)
  assert.match(unit, /^WantedBy=default\.target$/m)
  const plist = vmPlist(program)
  assert.match(plist, /<key>Label<\/key>\s*<string>build\.openagent\.vm<\/string>/)
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/)
  assert.match(plist, /<key>ExitTimeOut<\/key>\s*<integer>180<\/integer>/)
})
