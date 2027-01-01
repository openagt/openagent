import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { agentsByComputer } from './room.js'

test('how many sessions at once a computer has room for: one for every 2 CPUs and every 4 GB of memory, whichever gives fewer, from 4 to 99', () => {
  assert.equal(agentsByComputer({ cpus: 2, memory: 4 }), 4, 'a small computer keeps 4')
  assert.equal(agentsByComputer({ cpus: 8, memory: 15.6 }), 4)
  assert.equal(agentsByComputer({ cpus: 16, memory: 64 }), 8, 'its CPUs say')
  assert.equal(agentsByComputer({ cpus: 32, memory: 39 }), 9, 'its memory says')
  assert.equal(agentsByComputer({ cpus: 64, memory: 256 }), 32)
  assert.equal(agentsByComputer({ cpus: 512, memory: 4096 }), 99)
  assert.ok(Number.isInteger(agentsByComputer()), 'this computer')
})
