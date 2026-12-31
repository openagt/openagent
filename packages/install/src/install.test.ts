import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createServer, type AddressInfo } from 'node:net'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { freed, inCheckout, lastingNode } from './install.js'

/** A server holding a port of this computer's own, until it is closed. */
async function holding(): Promise<{ port: number; close: () => void }> {
  const server = createServer()
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return { port: (server.address() as AddressInfo).port, close: () => server.close() }
}

test('freed waits for a dashboard that is closing, and gives up on one that stays', async () => {
  const closing = await holding()
  setTimeout(closing.close, 400)
  assert.equal(await freed(closing.port, 5000), true)

  const staying = await holding()
  try {
    assert.equal(await freed(staying.port, 600), false)
    // Nothing was told to stop: it is asked once.
    assert.equal(await freed(staying.port, 0), false)
  } finally {
    staying.close()
  }
})

test("Homebrew's node is started by the path its upgrades keep, and any other node by its own", async () => {
  const prefix = await mkdtemp(join(tmpdir(), 'oa-brew-'))
  try {
    const versioned = join(prefix, 'Cellar', 'node@22', '22.20.0_1', 'bin', 'node')
    assert.equal(lastingNode(versioned), versioned, 'nothing there: the path it has')
    await mkdir(join(prefix, 'opt', 'node@22', 'bin'), { recursive: true })
    await writeFile(join(prefix, 'opt', 'node@22', 'bin', 'node'), '')
    assert.equal(lastingNode(versioned), join(prefix, 'opt', 'node@22', 'bin', 'node'))
    assert.equal(lastingNode(), process.execPath)
  } finally {
    await rm(prefix, { recursive: true, force: true })
  }
})

test("the dashboard is installed whenever a package manager brought the install, and the one beside it is used from a checkout", () => {
  const installed = [
    '/home/me/.npm/_npx/6913fdfd1ea7a741/node_modules/@openagt/install/dist/install.js',
    '/home/me/.cache/pnpm/dlx/8771caebaa7910c9a195e5dde9ce2b17/mw8pj3k8-1jlu/node_modules/.pnpm/@openagt+install@0.2.12/node_modules/@openagt/install/dist/install.js',
    '/tmp/bunx-1000-@openagt/install@0.2.9/node_modules/@openagt/install/dist/install.js',
    '/tmp/xfs-1a2b3c4d/dlx-4242/node_modules/@openagt/install/dist/install.js',
    '/usr/lib/node_modules/@openagt/install/dist/install.js',
  ]
  for (const path of installed) assert.equal(inCheckout(path), false, path)
  // A workspace links the package into node_modules; its real path is the checkout's own folder.
  assert.equal(inCheckout('/home/me/openagent/packages/install/dist/install.js'), true)
})
