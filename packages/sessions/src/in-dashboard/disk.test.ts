import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { LOW_BYTES, isLow, lowDisks } from './disk.js'

// A disk almost full, among those OpenAgent's projects and sessions work on: each disk read once,
// and the warning naming each project's checkouts there.

const GB = 1024 ** 3

test('a disk is almost full under a tenth free, or under 5 GB however large', () => {
  assert.equal(isLow(100 * GB, 20 * GB), false)
  assert.equal(isLow(100 * GB, 9 * GB), true)
  assert.equal(isLow(1000 * GB, LOW_BYTES - 1), true)
  assert.equal(isLow(0, 0), false)
})

test('each disk is read once, by its first folder; a full one names its projects\' checkouts, the largest first', async () => {
  const devices: Record<string, number> = { '/a/shop': 1, '/a/site': 1, '/a/empty': 1, '/b/big': 2, '/home/me/.openagent-sessions': 1 }
  const read: string[] = []
  const low = await lowDisks(
    [
      { path: '/a/shop', name: 'shop' },
      { path: '/a/site', name: 'site' },
      { path: '/a/empty', name: 'empty' },
      { path: '/b/big', name: 'big' },
      { path: '/home/me/.openagent-sessions' },
      { path: '/gone', name: 'gone' },
    ],
    {
      device: async path => {
        if (devices[path] === undefined) throw new Error('ENOENT')
        return devices[path]!
      },
      room: async path => {
        read.push(path)
        return path === '/a/shop' ? { total: 132 * GB, free: 9 * GB } : { total: 500 * GB, free: 300 * GB }
      },
      checkouts: async path => (path === '/a/shop' ? { count: 3, bytes: 234 * 1024 ** 2 } : path === '/a/site' ? { count: 67, bytes: 1.7 * GB } : { count: 0, bytes: 0 }),
    },
  )
  assert.deepEqual(read, ['/a/shop', '/b/big'])
  assert.deepEqual(low, [
    {
      path: '/a/shop',
      totalBytes: 132 * GB,
      freeBytes: 9 * GB,
      checkouts: [
        { name: 'site', bytes: 1.7 * GB },
        { name: 'shop', bytes: 234 * 1024 ** 2 },
      ],
    },
  ])
})
