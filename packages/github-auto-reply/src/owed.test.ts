import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addLeft, clear, leftPath, open, owe, owedPath, readLeft, readOwed, updateOwed } from './owed.js'

// What a run owes on GitHub: one file per run, beside the lines that wait for its next leg.

test("a run's owed list is kept beside its waiting lines, in the folder its runs are kept in; one comment once; a cleared one says when and how", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'owed-'))
  try {
    const path = owedPath(dir, 'r1')
    assert.equal(path, join(dir, '.agent-runner', 'runs', 'r1.github-owed.json'))
    assert.deepEqual(await readOwed(path), [], 'none yet')
    const a = { url: 'u-a', said: '@rom on #1: Why?', handed: '2026-12-06T15:00:00.000Z' }
    const b = { url: 'u-b', said: '@rom on #1: And this.', handed: '2026-12-06T15:01:00.000Z' }
    await updateOwed(path, lines => owe(lines, [a, b, b]))
    await updateOwed(path, lines => owe(lines, [{ ...a, handed: '2026-12-06T16:00:00.000Z' }]))
    assert.deepEqual(await readOwed(path), [a, b], 'a comment handed again keeps its first line')
    const cleared = await updateOwed(path, lines => clear(lines, 'u-a', '2026-12-06T15:05:00.000Z', 'u-reply'))
    assert.deepEqual(open(cleared), [b])
    assert.deepEqual(clear(cleared, 'u-a', 'later', 'again')[0]!.done, { at: '2026-12-06T15:05:00.000Z', how: 'u-reply' }, 'cleared once')
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), cleared)
    await writeFile(path, '{ torn')
    assert.deepEqual(await readOwed(path), [], 'a file that cannot be read owes nothing')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('the words a run may leave are kept beside its owed list, each address once, by their GitHub ids (#2700)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'left-'))
  try {
    const path = leftPath(owedPath(dir, 'r1'))
    assert.equal(path, join(dir, '.agent-runner', 'runs', 'r1.github-left.json'))
    assert.deepEqual(await readLeft(path), [])
    await addLeft(path, [{ url: 'u-a', id: 'IC_a' }, { url: 'u-b', id: 'IC_b' }, { url: 'u-a', id: 'IC_a' }])
    await addLeft(path, [{ url: 'u-b', id: 'IC_b' }])
    assert.deepEqual(await readLeft(path), [{ url: 'u-a', id: 'IC_a' }, { url: 'u-b', id: 'IC_b' }])
    await writeFile(path, '{ torn')
    assert.deepEqual(await readLeft(path), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
