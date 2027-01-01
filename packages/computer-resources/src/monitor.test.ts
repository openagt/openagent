import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { memoryStore } from '@openagt/local-data/testing'
import { readHours } from './history.js'
import { KEPT_MS } from './last-hour.js'
import { COUNTS_A_LOOK, Monitor } from './monitor.js'
import type { Use } from './processes.js'

// The monitor on a computer of 4 CPUs and 100 bytes of memory, whose every second the test says.

interface Second {
  /** How many of the CPUs worked, how many tasks had work, and the memory used. */
  busy?: number
  runnable?: number
  used?: number
  /** What each session used of the CPUs since the last look, in seconds of one, and its memory. */
  uses?: Record<string, Use>
  atWork?: number
}

function computer(start = Date.parse('2026-12-30T15:10:00Z'), store = memoryStore()) {
  let second: Second = {}
  let time = start
  let [busy, total] = [0, 0]
  const monitor = new Monitor({
    store,
    now: () => time,
    atWork: async () => second.atWork ?? 0,
    uses: async () => new Map(Object.entries(second.uses ?? {})),
    computer: { cpu: async () => ({ cpus: 4, busy, total, runnable: second.runnable ?? 0 }), memory: async () => ({ total: 100, used: second.used ?? 10 }) },
  })
  return {
    monitor,
    store,
    /** `seconds` seconds, each as `now` says. */
    async pass(seconds: number, now: Second) {
      second = now
      for (let at = 0; at < seconds; at++) {
        await monitor.count()
        time += 1_000
        busy += now.busy ?? 0
        total += 4
      }
    },
  }
}

test("a look says the agents' share of the CPUs and of the memory apart from everything else's, and what each session uses", async () => {
  const { monitor, pass } = computer()
  await pass(COUNTS_A_LOOK + 1, { busy: 3, runnable: 7, used: 60, uses: { a: { cpu: 8, memory: 20 }, b: { cpu: 2, memory: 10 } } })
  const [look] = monitor.looks
  assert.equal(monitor.looks.length, 1)
  assert.deepEqual([look!.agents, look!.other, look!.runnable, look!.agentsMemory], [0.5, 0.25, 7, 30])
  assert.deepEqual(monitor.sessions.get('a'), { cpu: 0.4, memory: 20 })
})

test("the agents never use more than is used: two readings are never of the same instant", async () => {
  const { monitor, pass } = computer()
  await pass(COUNTS_A_LOOK + 1, { busy: 1, used: 15, uses: { a: { cpu: 9, memory: 40 } } })
  assert.deepEqual([monitor.looks[0]!.agents, monitor.looks[0]!.other, monitor.looks[0]!.agentsMemory], [0.25, 0, 15])
})

test('each minute with an agent at work goes in the history, short of CPU or memory or not; one with none does not', async () => {
  const { monitor, pass, store } = computer()
  await pass(61, { busy: 4, runnable: 9, atWork: 3 })
  await pass(60, { busy: 2, runnable: 4, used: 96, atWork: 1 })
  await pass(60, { busy: 1, runnable: 1, atWork: 2 })
  await pass(60, { busy: 4, runnable: 99, atWork: 0 })
  const [hour, ...others] = await monitor.hours()
  assert.deepEqual(others, [])
  assert.deepEqual({ ...hour, other: 0 }, { at: '2026-12-30T15:00:00.000Z', minutes: 3, cpuShort: 1, memoryShort: 1, short: 2, agents: 0, other: 0, atOnce: 3 })
  assert.deepEqual(await readHours(store), [], 'saved a few minutes at a time')
  await monitor.save()
  assert.deepEqual(await readHours(store), await monitor.hours())
  await pass(5 * 60, { atWork: 1 })
  assert.equal((await readHours(store))[0]?.minutes, 8)
})

test('what cannot be saved is kept for the next save', async () => {
  const { monitor, pass, store } = computer()
  await pass(61, { atWork: 1 })
  const save = store.save
  store.save = async () => {
    throw new Error('the disk is full')
  }
  await assert.rejects(monitor.save(), /the disk is full/)
  store.save = save
  await monitor.save()
  assert.equal((await readHours(store))[0]?.minutes, 1)
})

test('stopped and started again, it goes on from the last hour it had; stopped before it looked, it leaves what was kept', async () => {
  const start = Date.parse('2026-12-30T15:10:00Z')
  const first = computer(start)
  await first.pass(20 * 60 + 1, { busy: 2 })
  await first.monitor.stop()
  const looks = first.monitor.looks
  assert.equal(looks.length, (20 * 60) / COUNTS_A_LOOK)
  await computer(start + 21 * 60_000, first.store).monitor.stop()
  const next = computer(start + 50 * 60_000, first.store)
  assert.equal(next.monitor.looks.length, 0)
  await next.pass(COUNTS_A_LOOK + 1, { busy: 4 })
  assert.deepEqual(next.monitor.looks.slice(0, -1), looks)
  assert.equal(next.monitor.looks.at(-1)!.other, 1)
  // What is older than an hour by now is not shown again.
  const later = computer(start + 75 * 60_000, first.store)
  await later.pass(COUNTS_A_LOOK + 1, {})
  assert.deepEqual(later.monitor.looks.slice(0, -1), looks.filter(look => look.at > start + 15 * 60_000 + COUNTS_A_LOOK * 1_000))
})

test('the looks of the last hour are kept, and no more', async () => {
  const { monitor, pass } = computer()
  await pass(KEPT_MS / 1_000 + 120, {})
  assert.equal(monitor.looks.length, KEPT_MS / 1_000 / COUNTS_A_LOOK)
})
