import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { VM_ADDRESS } from './address.js'
import { vmTemplate } from './template.js'

const size = { cpus: 4, memory: 8, disk: 100 }

test("the VM shares no folder, no SSH agent and no proxy password with its computer, and is made from Ubuntu's image", () => {
  const template = JSON.parse(vmTemplate(size, 'linux'))
  assert.deepEqual(template.base, ['template:_images/ubuntu-26.04'])
  assert.deepEqual(template.mounts, [])
  assert.deepEqual(template.ssh, { loadDotSSHPubKeys: false, forwardAgent: false, forwardX11: false })
  assert.equal(template.propagateProxyEnv, false)
  assert.deepEqual([template.cpus, template.memory, template.disk], [4, '8GiB', '100GiB'])
})

test("a program the VM's agents run is at the VM's address on the computer, never at its localhost, and the first 1024 ports nowhere", () => {
  const { portForwards } = JSON.parse(vmTemplate(size, 'darwin'))
  assert.deepEqual(
    portForwards.map((rule: { guestPortRange?: number[]; hostIP?: string; ignore?: boolean; proto: string }) => [rule.guestPortRange, rule.hostIP, rule.ignore, rule.proto]),
    [
      [[1, 1023], undefined, true, 'tcp'],
      [[1024, 65535], VM_ADDRESS, undefined, 'tcp'],
      [undefined, undefined, true, 'any'],
    ],
  )
})

test("on a Mac the VM is Apple's and kept from the Mac's localhost; on Linux it is QEMU's, which asks its DNS server on its own network", () => {
  const mac = JSON.parse(vmTemplate(size, 'darwin'))
  assert.equal(mac.vmType, 'vz')
  assert.deepEqual(mac.networkOpts, { hostLoopback: false })
  const linux = JSON.parse(vmTemplate(size, 'linux'))
  assert.equal(linux.vmType, 'qemu')
  assert.deepEqual(linux.hostResolver, { enabled: false })
  assert.deepEqual(linux.dns, ['192.168.5.3'])
})
