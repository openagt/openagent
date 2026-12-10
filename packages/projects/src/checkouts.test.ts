import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRANCHES_DIR } from '@openagt/git-branches'
import { KEPT_MS, checkoutsOf, forgetCheckouts } from './checkouts.js'

// The disk a project's checkouts take: one `du` over its `.branches`, kept ten minutes, an old
// measure answering while a new one is taken.

test('a project with no checkouts takes nothing, and is not measured', async () => {
  forgetCheckouts()
  const repo = await mkdtemp(join(tmpdir(), 'checkouts-'))
  try {
    assert.deepEqual(await checkoutsOf(repo, async () => assert.fail('no du for no checkouts')), { count: 0, bytes: 0 })
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('its checkouts are counted and measured once over their folder; the measure is kept, then taken again behind the old one', async () => {
  forgetCheckouts()
  const repo = await mkdtemp(join(tmpdir(), 'checkouts-'))
  try {
    for (const id of ['2026-12-01T00-00-00-000Z', '2026-12-02T00-00-00-000Z']) await mkdir(join(repo, BRANCHES_DIR, `agent-${id}`), { recursive: true })
    const measured: string[] = []
    let kib = 1024
    const du = async (path: string) => {
      measured.push(path)
      return kib
    }
    assert.deepEqual(await checkoutsOf(repo, du, 0), { count: 2, bytes: 1024 * 1024 })
    kib = 2048
    assert.deepEqual(await checkoutsOf(repo, du, KEPT_MS), { count: 2, bytes: 1024 * 1024 }, 'kept')
    assert.deepEqual(measured, [join(repo, BRANCHES_DIR)])
    // Older: the last measure answers, a new one is taken behind it, and answers next.
    assert.deepEqual(await checkoutsOf(repo, du, KEPT_MS + 1), { count: 2, bytes: 1024 * 1024 })
    assert.deepEqual(await checkoutsOf(repo, du, KEPT_MS + 2), { count: 2, bytes: 2048 * 1024 })
    assert.equal(measured.length, 2)
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})
