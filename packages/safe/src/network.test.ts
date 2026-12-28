import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { qemuScript } from './network.js'

const run = promisify(execFile)

/** The script, with a QEMU and a passt that write down what they were started with. */
async function withScript(check: (script: string, said: (who: string) => Promise<string[]>) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'qemu-'))
  try {
    for (const who of ['qemu', 'passt']) {
      await writeFile(join(dir, who), `#!/bin/sh\nfor arg in "$@"; do printf '%s\\n' "$arg"; done > "${join(dir, `${who}.args`)}"\n`)
      await chmod(join(dir, who), 0o755)
    }
    const script = join(dir, 'qemu-wrapper')
    await writeFile(script, qemuScript({ qemu: join(dir, 'qemu'), passt: join(dir, 'passt') }))
    await chmod(script, 0o755)
    await check(script, async who => (await readFile(join(dir, `${who}.args`), 'utf8')).trimEnd().split('\n'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("QEMU's own network, which reaches the computer's localhost, is replaced by passt's, which doesn't, and Lima's SSH port goes on", async () => {
  await withScript(async (script, said) => {
    await run(script, ['-m', '8192', '-netdev', 'user,id=net0,net=192.168.5.0/24,dhcpstart=192.168.5.15,hostfwd=tcp:127.0.0.1:60022-:22', '-device', 'virtio-net-pci,netdev=net0'])
    const socket = join(script, '..', 'network-60022.sock')
    assert.deepEqual(await said('qemu'), ['-m', '8192', '-netdev', `stream,id=net0,server=off,addr.type=unix,addr.path=${socket}`, '-device', 'virtio-net-pci,netdev=net0'])
    const passt = await said('passt')
    assert.deepEqual(passt.slice(0, 2), ['--socket', socket])
    assert.ok(passt.includes('--no-map-gw'), "the computer's localhost is at no address of the VM's network")
    assert.deepEqual(passt.slice(passt.indexOf('--tcp-ports'), passt.indexOf('--tcp-ports') + 2), ['--tcp-ports', '127.0.0.1/60022:22'])
    assert.deepEqual(passt.slice(passt.indexOf('--address'), passt.indexOf('--address') + 2), ['--address', '192.168.5.15'])
  })
})

test("asked what it can do, it is QEMU as it is; a network it doesn't know starts no VM", async () => {
  await withScript(async (script, said) => {
    await run(script, ['-version'])
    assert.deepEqual(await said('qemu'), ['-version'])
    await assert.rejects(run(script, ['-netdev', 'user,id=net0,hostfwd=tcp:0.0.0.0:60022-:22']), (err: { stderr: string }) => /does not know this network/.test(err.stderr))
  })
})
