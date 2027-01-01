import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import { mock, test } from 'node:test'
import { cpuIn, elsewhere, memoryIn, thisComputer, usedIn } from './computer.js'

test("Linux's /proc/stat: the time every CPU worked together, how many there are, and the tasks with work to do but the one that reads", () => {
  const stat = 'cpu  100 20 30 800 50 3 7 10 90 0\ncpu0 50 10 15 400 25 1 3 5 45 0\ncpu1 50 10 15 400 25 2 4 5 45 0\nintr 1 2 3\nprocs_running 68\nprocs_blocked 1\n'
  // Waiting for a disk (50) is no work; the time a virtual machine's host kept (10) is; the guests' (90) is in the first already.
  assert.deepEqual(cpuIn(stat), { cpus: 2, busy: 170, total: 1020, runnable: 67 })
})

test("Linux's memory in use leaves out what could be freed at once", () => {
  assert.deepEqual(memoryIn('MemTotal:       40991872 kB\nMemFree:          100000 kB\nMemAvailable:   36268724 kB\n'), { total: 40991872 * 1024, used: (40991872 - 36268724) * 1024 })
})

test("macOS' memory in use, as its Activity Monitor counts it", () => {
  const vmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                4000.
Pages active:                            300000.
Pages wired down:                        100000.
Pages purgeable:                          10000.
Anonymous pages:                         400000.
Pages stored in compressor:              500000.
Pages occupied by compressor:             60000.
`
  assert.equal(usedIn(vmStat), (400_000 - 10_000 + 100_000 + 60_000) * 16_384)
})

test('off Linux the load says how many tasks wait for a CPU only while the CPUs are all at work: it counts those that wait for the disk too', async () => {
  // Eight CPUs, read three times: 15% of the time at work, then 95%.
  let [busy, idle] = [0, 0]
  mock.method(os, 'cpus', () => Array.from({ length: 8 }, () => ({ model: '', speed: 0, times: { user: busy, nice: 0, sys: 0, irq: 0, idle } })))
  mock.method(os, 'loadavg', () => [9.6, 9.6, 9.6])
  syncBuiltinESMExports()
  try {
    const computer = elsewhere('linux')
    await computer.cpu()
    ;[busy, idle] = [150, 850]
    assert.equal((await computer.cpu()).runnable, 8, 'none waits')
    ;[busy, idle] = [1100, 900]
    assert.equal((await computer.cpu()).runnable, 9.6)
  } finally {
    mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('this computer has CPUs and memory, read either way', async () => {
  for (const computer of [thisComputer(), elsewhere('linux')]) {
    const [cpu, memory] = await Promise.all([computer.cpu(), computer.memory()])
    assert.ok(cpu.cpus > 0 && cpu.busy > 0 && cpu.total > cpu.busy && cpu.runnable >= 0, JSON.stringify(cpu))
    assert.ok(memory.used > 0 && memory.total > memory.used, JSON.stringify(memory))
  }
})
