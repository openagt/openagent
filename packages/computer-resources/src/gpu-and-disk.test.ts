import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { diskReader, movedIn } from './disk.js'
import { gpuIn, gpuReader } from './gpu.js'

test("nvidia-smi's lines, a GPU each, are one figure: how busy on average, their memory together", () => {
  assert.deepEqual(gpuIn('34, 2048, 12288\n66, 1024, 12288\n'), { busy: 0.5, used: 3 * 1024 ** 3, total: 24 * 1024 ** 3 })
  assert.deepEqual(gpuIn('[N/A], 2048, 12288\n'), { busy: 0, used: 2 * 1024 ** 3, total: 12 * 1024 ** 3 })
  assert.equal(gpuIn('No devices were found\n'), undefined)
})

test('a computer with no nvidia-smi is asked once; one whose answer fails now is asked again, a few seconds later', async () => {
  let asked = 0
  let time = 0
  const failing = (code: string) => gpuReader(async () => {
    asked++
    throw Object.assign(new Error('no'), { code })
  }, () => (time += 5_000))
  const none = failing('ENOENT')
  assert.deepEqual([await none(), await none(), asked], [undefined, undefined, 1])
  const later = failing('ETIMEDOUT')
  assert.deepEqual([await later(), await later(), asked], [undefined, undefined, 3])
})

test("a disk's reads and writes are found by its device's two numbers, large ones too", () => {
  const stats = '   8       0 sda 9 9 9 9 9 9 9 9 9 9 9\n   8       1 sda1 10 0 200 5 20 0 400 7 0 0 0\n 259     300 nvme0n1p300 1 0 2 1 1 0 4 1 0 0 0\n'
  assert.deepEqual(movedIn(stats, 8 * 256 + 1), { read: 200 * 512, written: 400 * 512 })
  // Linux keeps the second number's low 8 bits under the first, and the rest over it.
  assert.deepEqual(movedIn(stats, (300 >> 8) * 1_048_576 + 259 * 256 + (300 % 256)), { read: 2 * 512, written: 4 * 512 })
  assert.equal(movedIn(stats, 42), undefined)
})

test("the sessions' disk has a size and room; where the system does not say what it moves, no rate is said", async () => {
  let time = 0
  const disk = diskReader('/nowhere/diskstats', () => (time += 5_000))
  await disk()
  const seen = await disk()
  assert.ok(seen && seen.total > 0 && seen.free <= seen.total)
  assert.equal(seen.reads, undefined)
})
