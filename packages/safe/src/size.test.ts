import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { proposedSize, sizeAdvice, wrongSize } from './size.js'

const room = { cpus: 8, memory: 32, freeDisk: 400 }

test('the VM proposed has half of the CPUs and the memory, and the free disk up to 100 GB', () => {
  assert.deepEqual(proposedSize(room), { cpus: 4, memory: 16, disk: 100 })
  assert.deepEqual(proposedSize({ cpus: 1, memory: 1, freeDisk: 2 }), { cpus: 1, memory: 1, disk: 5 }, 'never less than a VM can be made with')
  assert.deepEqual(proposedSize({ cpus: 3, memory: 7, freeDisk: 40 }), { cpus: 1, memory: 3, disk: 40 })
})

test('below 4 GB of memory or 10 GB of free disk, a VM is recommended more, and never refused for it', () => {
  assert.equal(sizeAdvice({ cpus: 2, memory: 4, disk: 10 }, room), undefined)
  for (const [size, free] of [
    [{ cpus: 2, memory: 3, disk: 50 }, 400],
    [{ cpus: 2, memory: 8, disk: 50 }, 9],
    [{ cpus: 2, memory: 8, disk: 9 }, 400],
  ] as const) {
    assert.equal(sizeAdvice(size, { ...room, freeDisk: free }), 'We recommend at least 4 GB of memory and 10 GB of free disk.')
    assert.equal(wrongSize(size, { ...room, freeDisk: free }), undefined)
  }
})

test('a size is refused only where it cannot be: more than the computer has, parts of a number, or a disk that shrinks', () => {
  assert.equal(wrongSize({ cpus: 8, memory: 32, disk: 100 }, room), undefined)
  assert.match(wrongSize({ cpus: 9, memory: 8, disk: 100 }, room)!, /has only 8 CPUs/)
  assert.match(wrongSize({ cpus: 2, memory: 33, disk: 100 }, room)!, /has only 32 GB of memory/)
  assert.match(wrongSize({ cpus: 1.5, memory: 8, disk: 100 }, room)!, /whole numbers/)
  assert.match(wrongSize({ cpus: 0, memory: 8, disk: 100 }, room)!, /whole numbers/)
  assert.match(wrongSize({ cpus: 2, memory: 8, disk: 4 }, room)!, /at least 5 GB/)
  assert.match(wrongSize({ cpus: 2, memory: 8, disk: 60 }, room, { cpus: 4, memory: 16, disk: 80 })!, /can only grow: it has 80 GB/)
})
