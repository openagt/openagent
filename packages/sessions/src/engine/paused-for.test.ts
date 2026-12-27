import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { pausedFor, updatedPath } from './paused-for.js'

test("why OpenAgent paused a run: an update, from and to the commits its file names; an update still with a file that names none; a restart with no file", async () => {
  const repo = await mkdtemp(join(tmpdir(), 'paused-for-'))
  try {
    const id = '2026-12-09T15-33-35-971Z'
    assert.deepEqual(await pausedFor(repo, id), { openagent: 'restart' })
    await mkdir(dirname(updatedPath(repo, id)), { recursive: true })
    await writeFile(updatedPath(repo, id), JSON.stringify({ from: 'b429fa098393e8369e5735ae3f767d8c0a063027', to: 'f8c9db516590c68ca548d5fc22b003349a238f92' }))
    assert.deepEqual(await pausedFor(repo, id), { openagent: 'update', from: 'b429fa098393e8369e5735ae3f767d8c0a063027', to: 'f8c9db516590c68ca548d5fc22b003349a238f92' })
    // A file anyone with the project could write: what is no commit is left out.
    await writeFile(updatedPath(repo, id), JSON.stringify({ from: '--upload-pack=evil', to: 'f8c9db516' }))
    assert.deepEqual(await pausedFor(repo, id), { openagent: 'update', to: 'f8c9db516' })
    await writeFile(updatedPath(repo, id), '')
    assert.deepEqual(await pausedFor(repo, id), { openagent: 'update' })
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})
