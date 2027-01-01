import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { leftOf, listeningIn, sessionOfProcess, scanProcesses, stopProcesses, type SeenProcess } from './leftovers.js'

// What sessions leave running, as `/proc` shows it: a fake `/proc` of a few processes, and one real
// `sleep` carrying a session's mark, found and stopped.

const SESSION = '2026-12-08T10-00-00-000Z'
const BOOT_S = 1_765_000_000

interface FakeProcess {
  pid: number
  ppid: number
  pgid?: number
  startTicks: number
  env?: Record<string, string>
  cmd?: string[]
  cwd?: string
  sockets?: string[]
  tcp?: string
  net?: string
}

const TCP_HEAD = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n'

/** A row of `/proc/net/tcp`: a socket bound to `local` (as the table writes it) in state `st`, its inode `inode`. */
function tcpRow(local: string, st: string, inode: string): string {
  return `   0: ${local} 00000000:0000 ${st} 00000000:00000000 00:00000000 00000000  1002        0 ${inode} 1 0000000000000000 100 0 0 10 0\n`
}

async function fakeProc(processes: FakeProcess[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'proc-'))
  await writeFile(join(root, 'stat'), `cpu  1 2 3\nbtime ${BOOT_S}\nprocesses 10\n`)
  await mkdir(join(root, 'self', 'ns'), { recursive: true })
  await symlink('net:[4026531840]', join(root, 'self', 'ns', 'net'))
  for (const one of processes) {
    const dir = join(root, String(one.pid))
    await mkdir(join(dir, 'fd'), { recursive: true })
    await mkdir(join(dir, 'net'))
    await mkdir(join(dir, 'ns'))
    const fields = ['S', one.ppid, one.pgid ?? one.pid, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, one.startTicks, 0]
    await writeFile(join(dir, 'stat'), `${one.pid} (my (odd) name) ${fields.join(' ')}\n`)
    await writeFile(join(dir, 'environ'), Object.entries(one.env ?? {}).map(([k, v]) => `${k}=${v}\0`).join(''))
    await writeFile(join(dir, 'cmdline'), (one.cmd ?? ['sleep', '100']).map(arg => `${arg}\0`).join(''))
    if (one.cwd) await symlink(one.cwd, join(dir, 'cwd'))
    for (const [at, inode] of (one.sockets ?? []).entries()) await symlink(`socket:[${inode}]`, join(dir, 'fd', String(at + 3)))
    await writeFile(join(dir, 'net', 'tcp'), TCP_HEAD + (one.tcp ?? ''))
    await writeFile(join(dir, 'net', 'tcp6'), TCP_HEAD)
    await symlink(one.net ?? 'net:[4026531840]', join(dir, 'ns', 'net'))
  }
  return root
}

test("a session's processes are found by its mark, with their command, folder, start and the ports they listen on; another's are not its", async () => {
  const root = await fakeProc([
    { pid: 500, ppid: 1, startTicks: 1000, env: { OPENAGENT_SESSION_ID: SESSION, HOME: '/home/me' }, cmd: ['python3', '-m', 'http.server', '8765'], cwd: '/work/shop', sockets: ['777', '778'], tcp: tcpRow('00000000:223D', '0A', '777') + tcpRow('0100007F:1F90', '01', '778') },
    { pid: 600, ppid: 1, startTicks: 2000, env: { HOME: '/home/me' } },
    { pid: 700, ppid: 1, startTicks: 3000, env: { OPENAGENT_SESSION_ID: 'not an id' } },
  ])
  try {
    const seen = await scanProcesses({ root, ticksPerSecond: 100 })
    const server = seen.find(one => one.pid === 500)!
    assert.equal(server.sessionId, SESSION)
    assert.equal(server.command, 'python3 -m http.server 8765')
    assert.equal(server.cwd, '/work/shop')
    assert.equal(server.startedAt, new Date(BOOT_S * 1000 + 10_000).toISOString())
    // The established socket on 8080 is no listener.
    assert.deepEqual(server.ports, [{ address: '0.0.0.0', port: 8765 }])
    assert.equal(server.ownNetwork, false)
    assert.equal(seen.find(one => one.pid === 600)!.sessionId, undefined)
    assert.equal(seen.find(one => one.pid === 700)!.sessionId, undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a process in a network of its own (netns-run) says so, its ports read from its own table', async () => {
  const root = await fakeProc([{ pid: 500, ppid: 1, startTicks: 10, env: { OPENAGENT_SESSION_ID: SESSION }, sockets: ['9'], tcp: tcpRow('00000000:0BB8', '0A', '9'), net: 'net:[4026532000]' }])
  try {
    const [one] = await scanProcesses({ root, ticksPerSecond: 100 })
    assert.equal(one!.ownNetwork, true)
    assert.deepEqual(one!.ports, [{ address: '0.0.0.0', port: 3000 }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('the IPv6 table reads its addresses as people write them', () => {
  const table = TCP_HEAD + tcpRow('00000000000000000000000000000000:1F90', '0A', '1') + tcpRow('00000000000000000000000001000000:0050', '0A', '2') + tcpRow('0000000000000000FFFF00000100007F:0016', '0A', '3')
  assert.deepEqual([...listeningIn(table, true).values()], [
    { address: '::', port: 8080 },
    { address: '::1', port: 80 },
    { address: '::ffff:127.0.0.1', port: 22 },
  ])
})

/** A process as the scan sees it. */
function seen(pid: number, ppid: number, sessionId?: string, more: Partial<SeenProcess> = {}): SeenProcess {
  return { pid, ppid, pgid: pid, startTicks: pid * 10, startedAt: '2026-12-08T10:00:00.000Z', command: `cmd ${pid}`, ...(sessionId !== undefined ? { sessionId } : {}), ports: [], ownNetwork: false, ...more }
}

test('while its session works, what runs under its own process is the session at work; what left that tree is left running', () => {
  const processes = [seen(100, 1, SESSION), seen(101, 100, SESSION), seen(102, 101, SESSION), seen(200, 1, SESSION), seen(201, 200, SESSION), seen(300, 1)]
  assert.deepEqual(leftOf(processes, { id: SESSION, pid: 100 }).map(one => one.pid), [200, 201])
})

test("once its session's process is gone, or its pid is another process's, everything the session marked is left running", () => {
  const processes = [seen(101, 1, SESSION), seen(200, 1, SESSION)]
  assert.deepEqual(leftOf(processes, { id: SESSION, pid: 100 }).map(one => one.pid), [101, 200])
  // The card's pid now another session's process: its children are not this session's at work.
  const reused = [seen(100, 1, '2026-12-09T00-00-00-000Z'), seen(101, 100, SESSION)]
  assert.deepEqual(leftOf(reused, { id: SESSION, pid: 100, working: true }).map(one => one.pid), [101])
  // An unmarked one, the card's while it works: a session started by hand, whose agent alone is marked.
  const byHand = [seen(100, 1), seen(101, 100, SESSION)]
  assert.deepEqual(leftOf(byHand, { id: SESSION, pid: 100, working: true }).map(one => one.pid), [])
  assert.deepEqual(leftOf(byHand, { id: SESSION, pid: 100 }).map(one => one.pid), [101])
})

test('a stop tells a group whose every member is left over as one, else each process; SIGKILL follows for one still there', async () => {
  const leader = seen(200, 1, SESSION)
  const child = seen(201, 200, SESSION, { pgid: 200 })
  const lone = seen(300, 1, SESSION, { pgid: 290 })
  const stranger = seen(290, 1, undefined)
  const all = [leader, child, lone, stranger]
  const signals: [number, string][] = []
  await stopProcesses([leader, child, lone], async () => [lone, stranger], all, { kill: (pid, signal) => void signals.push([pid, signal]), wait: async () => {} })
  assert.deepEqual(signals, [
    [-200, 'SIGTERM'],
    [201, 'SIGTERM'],
    // Its group has a process the session did not leave: it alone is told.
    [300, 'SIGTERM'],
    [300, 'SIGKILL'],
  ])
})

test('a stop never signals init, nor a group by a pid of 1 or below', async () => {
  const signals: number[] = []
  const odd = [seen(1, 0, SESSION), seen(0, 0, SESSION)]
  await stopProcesses(odd, async () => odd, odd, { kill: pid => void signals.push(pid), wait: async () => {} })
  assert.deepEqual(signals, [])
})

test('a real process carrying a session mark is found, and a stop ends it', async () => {
  // An id no session has: only this sleep carries it.
  const id = '2099-01-01T00-00-00-000Z'
  const sleep = spawn('sleep', ['60'], { env: { ...process.env, OPENAGENT_SESSION_ID: id }, stdio: 'ignore' })
  const ended = new Promise<void>(done => sleep.on('exit', () => done()))
  try {
    await new Promise(done => sleep.on('spawn', done))
    const mine = async () => (await scanProcesses()).filter(one => one.sessionId === id)
    const found = await mine()
    assert.deepEqual(found.map(one => one.pid), [sleep.pid])
    assert.equal(found[0]!.command, 'sleep 60')
    assert.equal(await sessionOfProcess(sleep.pid!), id)
    await stopProcesses(found, mine, found, { graceMs: 50 })
    await ended
    assert.deepEqual(await mine(), [])
    assert.equal(await sessionOfProcess(sleep.pid!), undefined, 'it is gone')
  } finally {
    sleep.kill('SIGKILL')
  }
})

test('no /proc is nothing running; a /proc that cannot be read is a failed look, never taken for nothing', async () => {
  assert.deepEqual(await scanProcesses({ root: join(tmpdir(), 'no-such-proc-2608'), ticksPerSecond: 100 }), [])
  const root = await mkdtemp(join(tmpdir(), 'proc-'))
  try {
    await writeFile(join(root, 'stat'), 'cpu 1 2 3\n')
    await assert.rejects(() => scanProcesses({ root, ticksPerSecond: 100 }), /no boot time/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
