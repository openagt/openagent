import { strict as assert } from 'node:assert'
import { afterEach, beforeEach, test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { changeSecurity, readSecurity } from '@openagt/hooks'
import { runVmCommand, sizeWords, type VmIO } from './command.js'
import { fakeMachine } from './test-machine.js'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'vm-command-'))
  changeSecurity({ secureMode: false, vm: undefined, automationsPaused: undefined })
  await rm(join(process.env.XDG_CONFIG_HOME!, 'openagent-address'), { recursive: true, force: true })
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

/** The computer installed as `npx @openagt/install` installs it: a certificate for openagent.build, in this test's config folder. */
function installed(): void {
  const at = join(process.env.XDG_CONFIG_HOME!, 'openagent-address')
  mkdirSync(at, { recursive: true })
  writeFileSync(join(dir, 'openssl.cnf'), '[req]\ndistinguished_name = dn\nprompt = no\n[dn]\nCN = openagent.build\n[ext]\nsubjectAltName = DNS:openagent.build\n')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(at, 'key.pem'), '-out', join(at, 'cert.pem'), '-days', '1', '-config', join(dir, 'openssl.cnf'), '-extensions', 'ext'], { stdio: 'ignore' })
}

test('`openagent vm on` sets the VM up at half of the computer, asks the password in the terminal for what is missing, and says each step', async () => {
  installed()
  const { machine } = fakeMachine(dir)
  const { io, out, admin } = terminal()
  assert.equal(await runVmCommand(['on'], io, machine), 0)
  assert.deepEqual(admin, [['install QEMU']])
  assert.equal(out[0], '◆ Setting up a VM for your agents: 4 CPUs, 8 GB of memory, up to 100 GB of disk')
  assert.ok(out.includes("◆ Checking that the VM can't reach programs on this computer"))
  assert.match(out.join('\n'), /The VM is on\. OpenAgent in it: https:\/\/openagent\.build \(or http:\/\/127\.42\.0\.0\)/)
  assert.equal(readSecurity().vm, 'on')
  const again = terminal()
  assert.equal(await runVmCommand([], again.io, machine), 0)
  assert.equal(again.out[0], 'The VM is on: https://openagent.build (or http://127.42.0.0)')
  assert.equal(again.out[1], 'It has 2 CPUs, 4 GB of memory, up to 20 GB of disk.')
})

test('a size below what is recommended is said, and set up all the same', async () => {
  installed()
  const { machine } = fakeMachine(dir)
  const { io, out } = terminal()
  assert.equal(await runVmCommand(['on', '--memory', '2', '--disk', '8'], io, machine), 0)
  assert.equal(out[1], '  We recommend at least 4 GB of memory and 10 GB of free disk.')
})

test('without OpenAgent installed, `openagent vm on` says to install it first', async () => {
  const { machine, did } = fakeMachine(dir)
  const { io, err } = terminal()
  assert.equal(await runVmCommand(['on'], io, machine), 1)
  assert.deepEqual(err, ['Install OpenAgent on this computer first: run `npx @openagt/install` in a terminal.'])
  assert.deepEqual(did, [])
})

test('`openagent vm delete` lists the work not pushed and deletes only once the person says yes', async () => {
  installed()
  const { machine } = fakeMachine(dir)
  await runVmCommand(['on'], terminal().io, machine)
  const no = terminal(false)
  assert.equal(await runVmCommand(['delete'], no.io, machine), 1)
  assert.deepEqual(no.out, ['Not pushed, and lost with the VM:', '  shop: 1 commit not pushed', 'Nothing was deleted.'])
  assert.equal(readSecurity().vm, 'on')
  const yes = terminal(true)
  assert.equal(await runVmCommand(['delete'], yes.io, machine), 0)
  assert.equal(yes.out.at(-1), '◆ The VM is deleted. Your agents run on this computer again, at http://localhost:4200')
  assert.equal(readSecurity().vm, 'deleted')
})

test('`off`, `resize` and wrong words', async () => {
  installed()
  const { machine } = fakeMachine(dir)
  const { io, out, err } = terminal()
  assert.equal(await runVmCommand(['resize', '--memory', '8'], io, machine), 1)
  assert.deepEqual(err.splice(0), ['This computer has no VM yet: `openagent vm on` sets one up.'])
  await runVmCommand(['on'], io, machine)
  out.length = 0
  assert.equal(await runVmCommand(['resize', '--memory', '8'], io, machine), 0)
  assert.equal(out[0], '◆ Resizing the VM: 2 CPUs, 8 GB of memory, up to 20 GB of disk. It starts again for that')
  assert.equal(await runVmCommand(['off'], io, machine), 0)
  assert.equal(readSecurity().vm, 'off')
  assert.equal(await runVmCommand(['on', '--cpus', '2'], io, machine), 2, 'a VM set up already is resized, not set up again')
  assert.equal(await runVmCommand(['off', '--cpus', '2'], io, machine), 2)
  assert.equal(await runVmCommand(['remove'], io, machine), 2)
  assert.equal(await runVmCommand(['--help'], io, machine), 0)
  assert.match(out.at(-1)!, /openagent vm delete \[--yes\]/)
})

test('a size in words', () => {
  assert.equal(sizeWords({ cpus: 1, memory: 4, disk: 50 }), '1 CPU, 4 GB of memory, up to 50 GB of disk')
})
