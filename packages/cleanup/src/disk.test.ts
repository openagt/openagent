import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, realpath, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { personalFolder, sessionsHome } from '@openagt/local-data'
import { disksOf, measure, measureAgain, openagentFolders, readDisks } from './disk.js'
import { files, inFolder } from './test-folders.js'

// The disks OpenAgent's folders are on, read from real folders of a test's own.

const MIB = 1024 * 1024

test('a disk is told once, by the first of its folders, with what all of them take; nothing is said of that where one could not be measured', () =>
  inFolder(async dir => {
    const [a, b, gone] = ['a', 'b', 'gone'].map(name => join(dir, name)) as [string, string, string]
    await files(dir, ['a/one.bin', 'b/two.bin'], 2048)
    const sizes = await measure([a, b])
    const [disk, ...others] = await disksOf([a, b], sizes)
    assert.deepEqual([disk!.path, others], [a, []])
    assert.ok(disk!.openagentBytes! >= 4 * MIB && disk!.openagentBytes! < 5 * MIB)
    assert.ok(disk!.totalBytes > disk!.freeBytes && disk!.freeBytes > 0)
    // Every system has its devices on a disk of their own.
    assert.deepEqual((await disksOf([a, '/dev', b], sizes)).map(one => one.path), [a, '/dev'])
    assert.equal(await measure([a, gone]), undefined)
  }))

test("OpenAgent's folders are all of its own beside the person's, a link's where it leads, and its sessions' in each project; nothing else", () =>
  inFolder(async dir => {
    const personal = await realpath(await mkdir(personalFolder(), { recursive: true }).then(() => personalFolder()))
    await files(dir, ['shop/.branches/agent-1/a.ts', 'shop/src/a.ts', 'site/a.ts', 'images/a.png'])
    await symlink(join(dir, 'images'), `${personalFolder()}-images`)
    await mkdir(`${personalFolder()}ish`)
    const folders = await openagentFolders([{ dir: join(dir, 'shop') }, { dir: join(dir, 'site') }])
    assert.ok([personal, join(dir, 'images'), join(dir, 'shop/.branches')].every(one => folders.includes(one)))
    assert.ok(!folders.some(one => one.startsWith(join(dir, 'site')) || one.endsWith('ish')))
    await Promise.all([`${personalFolder()}-images`, `${personalFolder()}ish`].map(one => rm(one, { recursive: true })))
  }))

test('the disks are told at once, and what OpenAgent uses once it is measured; measured again, the last measure answers meanwhile', async () => {
  /** What OpenAgent uses, once no measure is under way. */
  const settled = async (): Promise<number | undefined> => {
    for (;;) {
      const { disks, measuring } = await readDisks([])
      if (!measuring) return disks[0]!.openagentBytes
      await new Promise(done => setTimeout(done, 10))
    }
  }
  await files(sessionsHome(), ['old/one.bin'], 2048)
  const first = await readDisks([])
  assert.deepEqual([first.disks.length, first.disks[0]!.openagentBytes, first.measuring], [1, undefined, true])
  const before = (await settled())!
  assert.ok(before >= 2 * MIB)
  await files(sessionsHome(), ['old/two.bin'], 2048)
  assert.equal(await settled(), before)
  await measureAgain()
  const again = await readDisks([])
  assert.deepEqual([again.disks[0]!.openagentBytes, again.measuring], [before, true])
  assert.ok((await settled())! >= before + 2 * MIB)
})
