import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { afterEach, beforeEach, test } from 'node:test'
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir, uptime } from 'node:os'
import { join } from 'node:path'
import { changeSafety, readSafety } from './safety.js'
import { fetchLima } from './lima.js'
import { fakeComputer } from './test-computer.js'
import { deleteVm, removeLeftovers, resizeVm, setUpVm, startVm, stopVm, unpushedWork, vmState, type Step } from './vm.js'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vm-'))
  changeSafety({ safeMode: false, vm: undefined })
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const size = { cpus: 2, memory: 4, disk: 20 }

test("the set-up installs what is missing as the administrator, makes the VM, starts it, puts OpenAgent in it with this plugin on, and checks it is closed off: only then is the computer's VM on, and started at each login", async () => {
  const { computer, did } = fakeComputer(dir)
  const steps: Step[] = []
  const asked: string[][] = []
  await setUpVm({ size, admin: async needs => void asked.push(needs.words), onStep: step => steps.push(step) }, computer)
  assert.deepEqual(steps, ['needs', 'lima', 'create', 'start', 'openagent', 'closed'])
  assert.deepEqual(asked, [['install QEMU']])
  assert.deepEqual(did, ['lima fetched', 'service off', 'network', 'create qemu', 'service on once: --tty=false start --foreground openagent', 'in vm: true', 'in vm: install', 'safe switched on in the VM', 'in vm: reach', 'service at login'])
  assert.deepEqual(readSafety(), { safeMode: false, vm: 'on' })
  assert.deepEqual(await vmState(computer), { vm: 'on', answers: true, size })
  await assert.rejects(setUpVm({ size, admin: async () => {} }, computer), /has a VM already/)
})

test("a VM that reaches a program on its computer's localhost is stopped, and isn't the computer's VM: the page says why", async () => {
  const { computer, did } = fakeComputer(dir, { inVm: async script => (script.includes('curl') ? '192.168.5.2\n' : '') })
  await assert.rejects(setUpVm({ size, admin: async () => {} }, computer), /can reach programs on this computer \(at 192\.168\.5\.2\)/)
  assert.equal(did.at(-1), 'service off', 'it does not go on running')
  assert.ok(!did.includes('service at login'), 'nor start at the next login')
  assert.equal(readSafety().vm, undefined)
  assert.deepEqual((await vmState(computer)).failed, { what: 'set up', words: 'The VM can reach programs on this computer (at 192.168.5.2), so it would not protect them. OpenAgent stopped the VM.' })
})

test('a size the computer cannot give is refused before anything is done', async () => {
  const { computer, did } = fakeComputer(dir)
  await assert.rejects(setUpVm({ size: { ...size, cpus: 9 }, admin: async () => {} }, computer), /has only 8 CPUs/)
  assert.deepEqual(did, [])
})

test("a VM's OpenAgent that will not switch this plugin on fails the set-up, saying why", async () => {
  const { computer } = fakeComputer(dir, { switchOn: async () => 'no plugin safe' })
  await assert.rejects(setUpVm({ size, admin: async () => {} }, computer), /OpenAgent runs in the VM, but Safe could not be switched on there: no plugin safe/)
  assert.equal(readSafety().vm, undefined)
})

test('stopped, the VM is kept; started, it is on again', async () => {
  const { computer, did } = fakeComputer(dir)
  await setUpVm({ size, admin: async () => {} }, computer)
  did.length = 0
  await stopVm(computer)
  assert.deepEqual(readSafety(), { safeMode: false, vm: 'off' })
  assert.deepEqual(await vmState(computer), { vm: 'off', answers: false, size })
  assert.equal(await unpushedWork(computer), undefined, "a stopped VM's work isn't listed")
  await startVm(computer)
  assert.deepEqual(readSafety(), { safeMode: false, vm: 'on' })
  assert.deepEqual(did, ['service off', 'service on: --tty=false start --foreground openagent'])
})

test('a VM that runs is stopped to be resized, and started again; its disk is given only when it changes', async () => {
  const { computer, did } = fakeComputer(dir)
  await setUpVm({ size, admin: async () => {} }, computer)
  did.length = 0
  await resizeVm({ ...size, memory: 8 }, computer)
  assert.deepEqual(did, ['service off', 'limactl edit --cpus 2 --memory 8 openagent', 'service on: --tty=false start --foreground openagent'])
  await assert.rejects(resizeVm({ ...size, disk: 10 }, computer), /can only grow/)
})

test("deleting lists nothing itself, takes the VM and its folder, and the computer's agents run on it again", async () => {
  const { computer, did } = fakeComputer(dir)
  await setUpVm({ size, admin: async () => {} }, computer)
  assert.deepEqual(await unpushedWork(computer), [{ folder: 'shop', commits: 1, files: 0, stashes: 0 }])
  did.length = 0
  await deleteVm(computer)
  assert.deepEqual(did, ['service off', 'limactl delete --force openagent'])
  assert.deepEqual(readSafety(), { safeMode: false, vm: 'deleted' })
  await assert.rejects(stat(computer.places.folder), { code: 'ENOENT' })
  assert.deepEqual(await vmState(computer), { vm: 'none', answers: false })
  await assert.rejects(deleteVm(computer), /has no VM yet/)
})

test("what a set-up cut short left is taken off by the uninstall, where there is no VM to keep", async () => {
  const { computer, did } = fakeComputer(dir)
  await removeLeftovers(computer)
  assert.deepEqual(did, [], 'nothing of a VM here: nothing is touched')
  // OpenAgent stopped at "Installing OpenAgent in the VM": the VM was made, and nobody's yet.
  await mkdir(computer.places.folder, { recursive: true })
  await computer.create('{"vmType":"qemu"}')
  did.length = 0
  await removeLeftovers(computer)
  assert.deepEqual(did, ['service off', 'limactl delete --force openagent'])
  await assert.rejects(stat(computer.places.folder), { code: 'ENOENT' })
  changeSafety({ vm: 'on' })
  await assert.rejects(removeLeftovers(computer), /openagent vm delete/, "the computer's VM goes only by its own command")
})

test('one thing at a time: a second press while the first goes is refused, and a process of before the computer started is no longer at it', async () => {
  const { computer } = fakeComputer(dir)
  await setUpVm({ size, admin: async () => {} }, computer)
  const both = await Promise.allSettled([stopVm(computer), stopVm(computer)])
  assert.deepEqual(both.map(one => one.status).sort(), ['fulfilled', 'rejected'], 'either may be first')
  assert.match(String(both.find(one => one.status === 'rejected')?.reason), /The VM is busy \(stop\)/)
  // This very process, as a number an old record has again after a restart.
  await writeFile(computer.places.setUp, JSON.stringify({ doing: 'start', pid: process.pid, since: Date.now() - (uptime() + 60) * 1000 }))
  assert.equal((await vmState(computer)).doing, undefined)
  await startVm(computer)
})

test('the VM set up with no connection says who did not answer, not "fetch failed"', async t => {
  t.mock.method(globalThis, 'fetch', async () => Promise.reject(new TypeError('fetch failed')))
  await assert.rejects(fetchLima(fakeComputer(dir).computer.places, { url: 'https://github.com/lima-vm/lima/x.tar.gz', sha256: '' }), { message: 'Could not download Lima, which runs the VM: GitHub did not answer. Is this computer online? Try again.' })
})
