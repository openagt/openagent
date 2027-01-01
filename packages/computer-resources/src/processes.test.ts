import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { processLooks } from './processes.js'

// What each session's processes use, by a `/proc` of the test's own.

interface Fake {
  pid: number
  ppid?: number
  start?: number
  /** Its own CPU time, and its ended children's. */
  time?: number
  children?: number
  memory?: number
}

/** A `/proc` whose processes the test `t` says, and the looks at it; `runs` says whose each pid is. */
async function proc(t: TestContext, sessions: Record<number, string>) {
  const root = await mkdtemp(join(tmpdir(), 'proc-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const asked: number[] = []
  const look = processLooks(root, async pid => {
    asked.push(pid)
    return sessions[pid]
  })
  let there: number[] = []
  return {
    sessions,
    asked,
    async look(...processes: Fake[]) {
      for (const pid of there) await rm(join(root, String(pid)), { recursive: true })
      there = processes.map(one => one.pid)
      for (const { pid, ppid = 1, start = 5, time = 0, children = 0, memory = 0 } of processes) {
        await mkdir(join(root, String(pid)))
        const fields = ['S', ppid, 0, 0, 0, 0, 0, 0, 0, 0, 0, time, 0, children, 0, 20, 0, 1, 0, start]
        await writeFile(join(root, String(pid), 'stat'), `${pid} (a (b) c) ${fields.join(' ')}\n`)
        await writeFile(join(root, String(pid), 'status'), `Name:\ta\nVmRSS:\t9999 kB\nRssAnon:\t    ${memory} kB\n`)
      }
      return Object.fromEntries(await look())
    },
  }
}

test("a session's CPU time and memory are its processes' together; one no session started is nobody's", async t => {
  const fake = await proc(t, { 10: 'a', 11: 'a', 20: 'b' })
  assert.deepEqual(await fake.look({ pid: 10, time: 100, memory: 5 }, { pid: 11, ppid: 10, time: 50, memory: 3 }, { pid: 20, time: 7, memory: 1 }, { pid: 30, time: 900, memory: 99 }), {
    a: { cpu: 0, memory: 8 * 1024 },
    b: { cpu: 0, memory: 1024 },
  }, 'the first look knows no time before it')
  assert.deepEqual(await fake.look({ pid: 10, time: 130, memory: 5 }, { pid: 11, ppid: 10, time: 60, memory: 4 }, { pid: 20, time: 7, memory: 1 }, { pid: 30, time: 990 }), {
    a: { cpu: 40, memory: 9 * 1024 },
    b: { cpu: 0, memory: 1024 },
  })
})

test('a build made of processes that start and end between two looks counts, once: their time goes to their parent', async t => {
  const fake = await proc(t, { 10: 'a', 11: 'a', 12: 'a' })
  await fake.look({ pid: 10, time: 10 }, { pid: 11, ppid: 10, time: 100 }, { pid: 12, ppid: 11, time: 40 })
  // 11 and its child 12 ended, 20 and 5 later; so did others no look saw, with 300.
  assert.equal((await fake.look({ pid: 10, time: 15, children: 100 + 20 + 40 + 5 + 300 }))['a']?.cpu, 5 + 20 + 5 + 300)
})

test('one that ended and whose parent is gone takes nothing off what the others used', async t => {
  const fake = await proc(t, { 10: 'a', 11: 'a' })
  await fake.look({ pid: 10, time: 10 }, { pid: 11, ppid: 1, time: 5000 })
  assert.equal((await fake.look({ pid: 10, time: 30 }))['a']?.cpu, 20)
})

test('whose a process is, is asked once; one just started with no mark once more; a pid given again is another process', async t => {
  const fake = await proc(t, { 10: 'a' })
  for (let look = 0; look < 4; look++) await fake.look({ pid: 10 }, { pid: 30 })
  assert.deepEqual(fake.asked, [10, 30, 30])
  // Seen between its start and becoming the program it was started for: its mark comes with the program.
  await fake.look({ pid: 10 }, { pid: 40, start: 9 })
  fake.sessions[40] = 'a'
  assert.equal((await fake.look({ pid: 10, memory: 1 }, { pid: 40, start: 9, memory: 1 }))['a']?.memory, 2 * 1024)
  fake.sessions[10] = 'b'
  assert.deepEqual(Object.keys(await fake.look({ pid: 10, start: 77 })), ['b'])
})

test('where there is no /proc, no session uses anything known', async () => {
  assert.equal((await processLooks('/nowhere/proc')()).size, 0)
})
