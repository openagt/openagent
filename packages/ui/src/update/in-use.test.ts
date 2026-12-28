import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { unusedOf } from './in-use.js'

test('a folder a process runs from is in use, by its real path too; one whose name only begins alike is not; none is unused when the processes cannot be listed', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'openagent-in-use-')))
  try {
    await mkdir(join(root, 'state', 'a'), { recursive: true })
    await symlink(join(root, 'state'), join(root, 'link'))
    const [a, b] = [join(root, 'link', 'a'), join(root, 'link', 'b')]
    assert.deepEqual(await unusedOf([a, b], async () => `node ${root}/state/a/packages/sessions/bin/agent-runner run\n`), [b])
    assert.deepEqual(await unusedOf([a, b], async () => `node ${a}/bin.js\nnode ${root}/link/bc/bin.js\n`), [b])
    assert.deepEqual(await unusedOf([a, b], async () => Promise.reject(new Error('no ps'))), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
