import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { afterEach, beforeEach, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeSafety, readSafety } from './safety.js'
import { runVmCommand, sizeWords, type VmIO } from './command.js'
import { fakeComputer } from './test-computer.js'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vm-command-'))
  changeSafety({ safeMode: false, vm: undefined })
})
afterEach(() => rm(dir, { recursive: true, force: true }))

/** A terminal whose person answers `yes`, as told; what it printed is in `out` and `err`. */
function terminal(yes = false) {
  const out: string[] = []
  const err: string[] = []
  const admin: string[][] = []
  const io: VmIO = { out: line => void out.push(line), err: line => void err.push(line), confirm: async () => yes, admin: async needs => void admin.push(needs.words) }
  return { io, out, err, admin }
}

test('`openagent vm on` sets the VM up at half of the computer, asks the password in the terminal for what is missing, and says each step', async () => {
  const { computer } = fakeComputer(dir)
  const { io, out, admin } = terminal()
  assert.equal(await runVmCommand(['on'], io, computer), 0)
  assert.deepEqual(admin, [['install QEMU']])
  assert.equal(out[0], '◆ Setting up a VM for your agents: 4 CPUs, 8 GB of memory, up to 100 GB of disk')
  assert.ok(out.includes("◆ Checking that the VM can't reach programs on this computer"))
  assert.match(out.join('\n'), /The VM is on\. Its OpenAgent is at http:\/\/127\.42\.0\.0:4200\n  The VM starts whenever you sign in\. OpenAgent on this computer stays at http:\/\/localhost:4200\.\n  Its automations still start agents outside the VM: switch them off on its Automations page, and set them up again in the VM\./)
  assert.equal(readSafety().vm, 'on')
  const again = terminal()
  assert.equal(await runVmCommand([], again.io, computer), 0)
  assert.equal(again.out[0], 'The VM is on: http://127.42.0.0:4200')
  assert.equal(again.out[1], 'It has 2 CPUs, 4 GB of memory, up to 20 GB of disk.')
})

test('a size below what is recommended is said, and set up all the same', async () => {
  const { computer } = fakeComputer(dir)
  const { io, out } = terminal()
  assert.equal(await runVmCommand(['on', '--memory', '2', '--disk', '8'], io, computer), 0)
  assert.equal(out[1], '  We recommend at least 4 GB of memory and 10 GB of free disk.')
})

test('`openagent vm delete` lists the work not pushed and deletes only once the person says yes', async () => {
  const { computer } = fakeComputer(dir)
  await runVmCommand(['on'], terminal().io, computer)
  const no = terminal(false)
  assert.equal(await runVmCommand(['delete'], no.io, computer), 1)
  assert.deepEqual(no.out, ["This work isn't pushed, and will be lost:", '  shop: 1 commit not pushed', 'Nothing was deleted.'])
  assert.equal(readSafety().vm, 'on')
  const yes = terminal(true)
  assert.equal(await runVmCommand(['delete'], yes.io, computer), 0)
  assert.equal(yes.out.at(-1), '◆ The VM is deleted. Your agents run on this computer again, at http://localhost:4200')
  assert.equal(readSafety().vm, 'deleted')
})

test('`off`, `resize` and wrong words', async () => {
  const { computer, did } = fakeComputer(dir)
  const { io, out, err } = terminal()
  assert.equal(await runVmCommand(['resize', '--memory', '8'], io, computer), 1)
  assert.deepEqual(err.splice(0), ['This computer has no VM yet: `openagent vm on` sets one up.'])
  await runVmCommand(['on'], io, computer)
  out.length = 0
  assert.equal(await runVmCommand(['resize', '--memory', '8'], io, computer), 0)
  assert.equal(out[0], '◆ Resizing the VM: 2 CPUs, 8 GB of memory, up to 20 GB of disk. The VM restarts for this.')
  did.length = 0
  out.length = 0
  assert.equal(await runVmCommand(['on'], io, computer), 0)
  assert.deepEqual([did, out[0]], [[], '◆ The VM is already running.'], 'a VM that runs is not started again, which would stop every agent in it')
  assert.equal(await runVmCommand(['off'], io, computer), 0)
  assert.equal(readSafety().vm, 'off')
  assert.equal(await runVmCommand(['on', '--cpus', '2'], io, computer), 2, 'a VM set up already is resized, not set up again')
  assert.equal(await runVmCommand(['off', '--cpus', '2'], io, computer), 2)
  assert.equal(await runVmCommand(['remove'], io, computer), 2)
  assert.equal(await runVmCommand(['--help'], io, computer), 0)
  assert.match(out.at(-1)!, /openagent vm delete \[--yes\]/)
})

test('a size in words', () => {
  assert.equal(sizeWords({ cpus: 1, memory: 4, disk: 50 }), '1 CPU, 4 GB of memory, up to 50 GB of disk')
})
