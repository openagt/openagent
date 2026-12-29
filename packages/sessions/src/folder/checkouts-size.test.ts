import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRANCHES_DIR } from './names.js'
import { SCRATCH_GOES, scratchFolder } from './scratch.js'
import { sessionFolder } from './session-folders.js'
import { KEPT_MS, checkoutsOf, forgetCheckouts } from './checkouts-size.js'

// The disk a project's checkouts take: one `du` over its `.branches` and their sessions' scratch
// folders, kept ten minutes, an old measure answering while a new one is taken.

test('a project with no checkouts takes nothing, and is not measured', async () => {
  forgetCheckouts()
  const repo = await mkdtemp(join(tmpdir(), 'checkouts-'))
  try {
    assert.deepEqual(await checkoutsOf(repo, async () => assert.fail('no du for no checkouts')), { count: 0, bytes: 0 })
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('its checkouts are counted and measured once with the scratch folders they have, and the ones a checkout of its left in use; the measure is kept, then taken again behind the old one', async () => {
  forgetCheckouts()
  const repo = await mkdtemp(join(tmpdir(), 'checkouts-'))
  const home = await mkdtemp(join(tmpdir(), 'checkouts-sessions-'))
  try {
    const [one, two] = ['2026-12-01T00-00-00-000Z', '2026-12-02T00-00-00-000Z'] as const
    for (const id of [one, two]) await mkdir(join(repo, BRANCHES_DIR, `agent-${id}`), { recursive: true })
    // The first session has a scratch folder; the second has none, and none is measured for it.
    await mkdir(scratchFolder(home, one), { recursive: true })
    // A third's checkout went while a server it left still served its scratch folder; a fourth's was another project's.
    const [three, four] = ['2026-12-03T00-00-00-000Z', '2026-12-04T00-00-00-000Z'] as const
    for (const [id, of] of [[three, repo], [four, '/elsewhere']] as const) {
      await mkdir(scratchFolder(home, id), { recursive: true })
      await writeFile(join(sessionFolder(home, id), SCRATCH_GOES), of)
    }
    const measured: (readonly string[])[] = []
    let kib = 1024
    const du = async (paths: readonly string[]) => {
      measured.push(paths)
      return kib
    }
    assert.deepEqual(await checkoutsOf(repo, du, 0, home), { count: 2, bytes: 1024 * 1024 })
    kib = 2048
    assert.deepEqual(await checkoutsOf(repo, du, KEPT_MS, home), { count: 2, bytes: 1024 * 1024 }, 'kept')
    assert.deepEqual(measured, [[join(repo, BRANCHES_DIR), scratchFolder(home, one), scratchFolder(home, three)]])
    // Older: the last measure answers, a new one is taken behind it, and answers next.
    assert.deepEqual(await checkoutsOf(repo, du, KEPT_MS + 1, home), { count: 2, bytes: 1024 * 1024 })
    assert.deepEqual(await checkoutsOf(repo, du, KEPT_MS + 2, home), { count: 2, bytes: 2048 * 1024 })
    assert.equal(measured.length, 2)
  } finally {
    await rm(repo, { recursive: true, force: true })
    await rm(home, { recursive: true, force: true })
  }
})
