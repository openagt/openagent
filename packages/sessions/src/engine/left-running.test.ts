import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { worktreePath } from '../folder/own-folder.js'
import { logCardFile, logDiaryFile } from '@openagt/agent-driver'
import type { SeenProcess } from '../leftovers.js'
import { liveDir } from './live-card.js'
import { writeSession } from '../record-store.js'
import { leftRunning, leftTrees, stopLeft, waitingIn } from './left-running.js'

// What each session left running, by session: its processes outside its session's own, one row per
// tree, and what its agent waits on in the background while it works; and the stop of what it left.

const WORKING = '2026-12-10T17-54-42-193Z'
const ENDED = '2026-12-08T10-00-00-000Z'
const HERE = 'this-box'

function seen(pid: number, ppid: number, sessionId: string | undefined, more: Partial<SeenProcess> = {}): SeenProcess {
  return { pid, ppid, pgid: pid, startTicks: pid * 10, startedAt: '2026-12-10T18:00:00.000Z', command: `cmd ${pid}`, ...(sessionId !== undefined ? { sessionId } : {}), ports: [], ownNetwork: false, ...more }
}

/** A project folder with a session's live card, and its diary, in the session's checkout. */
async function projectWith(sessions: { id: string; status: string; pid?: number; title?: string; endedAt?: string; diary?: object[] }[]): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), 'left-'))
  for (const session of sessions) {
    const dir = liveDir(worktreePath(repo, session.id))
    await mkdir(dir, { recursive: true })
    const card = { id: session.id, startedAt: '2026-12-10T17:54:42.492Z', status: session.status, title: session.title, ...(session.endedAt ? { endedAt: session.endedAt } : {}), caller: { runner: { host: HERE, pid: session.pid }, host: HERE, pid: session.pid } }
    await writeFile(join(dir, logCardFile(session.id)), JSON.stringify(card))
    await writeFile(join(dir, logDiaryFile(session.id)), (session.diary ?? []).map(line => JSON.stringify(line) + '\n').join(''))
  }
  return repo
}

test('what the agent waits on is the last set its driver said, its subagents aside; none once it woke', () => {
  const sleep = { id: 'b1', command: 'sleep 2400; github open', since: '2026-12-10T17:56:00.000Z' }
  assert.deepEqual(
    waitingIn([
      { kind: 'subagent', task: 'a1' },
      { kind: 'background', tasks: [sleep, { id: 'a1', description: 'Explore', since: '2026-12-10T17:55:00.000Z' }] },
      { kind: 'tokens' },
    ]),
    [sleep],
  )
  assert.deepEqual(waitingIn([{ kind: 'background', tasks: [sleep] }, { kind: 'background', tasks: [] }]), [])
  assert.deepEqual(waitingIn([]), [])
})

test('what one command started is one row, under its topmost process, with the ports of its tree and whether they are in a network of its own', () => {
  const rows = leftTrees([
    seen(10, 1, ENDED, { command: 'netns-run python3 -m http.server 8765' }),
    seen(11, 10, ENDED, { command: 'unshare', ownNetwork: true }),
    seen(12, 11, ENDED, { command: 'python3 -m http.server 8765', ports: [{ address: '0.0.0.0', port: 8765 }], ownNetwork: true }),
    seen(20, 1, ENDED, { command: 'sleep 999' }),
  ])
  assert.deepEqual(
    rows.map(row => [row.pid, row.command, row.ports, row.ownNetwork, row.under]),
    [
      [10, 'netns-run python3 -m http.server 8765', [{ address: '0.0.0.0', port: 8765 }], true, 2],
      [20, 'sleep 999', [], false, 0],
    ],
  )
})

test("each session's leftovers come with its project, name and end; a working one's agent at work is not listed, what it waits on in the background is", async () => {
  const sleep = { id: 'b1', command: 'sleep 2400; github open', since: '2026-12-10T17:56:00.000Z' }
  const repo = await projectWith([
    { id: WORKING, status: 'running', pid: 100, title: 'Test PR', diary: [{ kind: 'background', tasks: [sleep] }] },
    { id: ENDED, status: 'done', title: 'Show the mock', endedAt: '2026-12-08T11:00:00.000Z' },
  ])
  try {
    const processes = [
      // The working session: its process, its agent, the agent's background sleep.
      seen(100, 1, WORKING),
      seen(101, 100, WORKING),
      seen(102, 101, WORKING, { command: 'sleep 2400' }),
      // The ended session's server, long after its turn.
      seen(300, 1, ENDED, { command: 'python3 -m http.server 8765', ports: [{ address: '0.0.0.0', port: 8765 }] }),
      // A session no place here knows: another dashboard's, perhaps at work. Never listed.
      seen(400, 1, '2026-12-01T00-00-00-000Z', { command: 'node server.js' }),
    ]
    const { sessions, unread } = await leftRunning([{ dir: repo, projectId: 'shop' }], undefined, { scan: async () => processes, host: HERE })
    assert.deepEqual(
      sessions.map(session => [session.sessionId, session.projectId, session.title, session.status, session.endedAt, session.processes.map(one => one.command), session.waiting.map(task => task.command)]),
      [
        [WORKING, 'shop', 'Test PR', 'running', undefined, [], ['sleep 2400; github open']],
        [ENDED, 'shop', 'Show the mock', 'done', '2026-12-08T11:00:00.000Z', ['python3 -m http.server 8765'], []],
      ],
    )
    // It is said unread, never listed: what was shown of a session stands while it is.
    assert.deepEqual(unread, ['2026-12-01T00-00-00-000Z'])
    const one = await leftRunning([{ dir: repo, projectId: 'shop' }], ENDED, { scan: async () => processes, host: HERE })
    assert.deepEqual([one.sessions.map(session => session.sessionId), one.unread], [[ENDED], []])
    // A working one renamed goes by that name, which its record alone has.
    await writeSession(repo, { id: WORKING, startedAt: '2026-12-10T17:54:42.492Z', status: 'running', title: 'Retry the PR', renamed: true }, [])
    const renamed = await leftRunning([{ dir: repo, projectId: 'shop' }], WORKING, { scan: async () => processes, host: HERE })
    assert.deepEqual(renamed.sessions.map(session => session.title), ['Retry the PR'])
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test('a session whose card or diary cannot be read right now, as its record is written, is said unread, not empty', async () => {
  const repo = await projectWith([{ id: WORKING, status: 'running', pid: 100, diary: [] }])
  try {
    const processes = [seen(100, 1, WORKING), seen(200, 1, WORKING), seen(300, 1, ENDED)]
    // The working session's diary gone for a moment; the ended session's card not there to read.
    await rm(join(liveDir(worktreePath(repo, WORKING)), logDiaryFile(WORKING)))
    const read = await leftRunning([{ dir: repo, projectId: 'shop' }], undefined, { scan: async () => processes, host: HERE })
    assert.deepEqual(read, { sessions: [], unread: [ENDED, WORKING].sort() })
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

test("a stop reaches only what the session left: never its session's own process at work, nor a pid named with another start time, nor a session no place knows", async () => {
  const repo = await projectWith([{ id: WORKING, status: 'running', pid: 100 }])
  try {
    const processes = [seen(100, 1, WORKING), seen(101, 100, WORKING), seen(200, 1, WORKING), seen(201, 200, WORKING, { pgid: 200 })]
    const signals: [number, string][] = []
    const deps = { scan: async () => processes, host: HERE, kill: (pid: number, signal: NodeJS.Signals) => void signals.push([pid, signal]), wait: async () => {} }
    const places = [{ dir: repo, projectId: 'shop' }]
    assert.equal(await stopLeft(places, WORKING, { pid: 101, startTicks: 1010 }, deps), 0)
    assert.equal(await stopLeft(places, WORKING, { pid: 200, startTicks: 1 }, deps), 0)
    assert.equal(await stopLeft([], WORKING, undefined, deps), 0)
    assert.deepEqual(signals, [])
    // The server and what it started, as its group; the scan after still sees them: SIGKILL.
    assert.equal(await stopLeft(places, WORKING, { pid: 200, startTicks: 2000 }, deps), 2)
    assert.deepEqual(signals, [
      [-200, 'SIGTERM'],
      [201, 'SIGTERM'],
      [-200, 'SIGKILL'],
      [201, 'SIGKILL'],
    ])
  } finally {
    await rm(repo, { recursive: true, force: true })
  }
})

/** Claude Code's shell for one command, as its command line reads joined: its snapshot sourced, its options set, then the command in `eval '…'`. */
function claudeShell(asked: string): string {
  const quoted = asked.replaceAll("'", `'"'"'`)
  return `/bin/bash -c source /home/me/.claude/shell-snapshots/snapshot-bash-1765-ab12.sh 2>/dev/null || true && \\builtin shopt -u extglob failglob 2>/dev/null || true && eval '${quoted}' \\< /dev/null && pwd -P >| /tmp/claude-ab12-cwd`
}

test("a row is named by the command a person recognizes, not the shell it ran in: what runs under it, else what the shell was asked (#2608)", () => {
  const asked = "mkdir -p /tmp/mock && cd /tmp/mock && printf '<h1>Mock</h1>\\n' > index.html && nohup python3 -m http.server 8731 --bind 0.0.0.0 > server.log 2>&1 &"
  const [server, waiting, loop] = leftTrees([
    // The `… &` list, forked by Claude Code's shell, which has ended: its command line is the shell's.
    seen(10, 1, ENDED, { command: claudeShell(asked) }),
    seen(11, 10, ENDED, { command: 'python3 -m http.server 8731 --bind 0.0.0.0', ports: [{ address: '0.0.0.0', port: 8731 }] }),
    // A retry in a shell that waits on its sleep, then opens the pull request.
    seen(20, 1, ENDED, { command: 'bash -lc sleep 2400; github open' }),
    seen(21, 20, ENDED, { command: 'sleep 2400' }),
    // A shell at work on its own: what it was asked.
    seen(30, 1, ENDED, { command: claudeShell("while true; do date >> /tmp/ticks; sleep 60; done") }),
  ])
  assert.equal(server!.command, 'python3 -m http.server 8731 --bind 0.0.0.0')
  assert.equal(server!.startedWith, asked)
  assert.equal(server!.pid, 10, 'a stop still takes the whole tree, from its top')
  assert.deepEqual([waiting!.command, waiting!.startedWith], ['sleep 2400', 'sleep 2400; github open'])
  assert.deepEqual([loop!.command, loop!.startedWith], ['while true; do date >> /tmp/ticks; sleep 60; done', undefined])
})

test('under a shell, the child whose tree listens names the row, else the earliest', () => {
  const [row] = leftTrees([
    seen(10, 1, ENDED, { command: 'sh -c npm run dev & tail -f log' }),
    seen(11, 10, ENDED, { command: 'tail -f log', startTicks: 1 }),
    seen(12, 10, ENDED, { command: 'npm run dev', startTicks: 2 }),
    seen(13, 12, ENDED, { command: 'node vite.js', ports: [{ address: '0.0.0.0', port: 5173 }] }),
  ])
  assert.equal(row!.command, 'npm run dev')
  assert.deepEqual(row!.ports, [{ address: '0.0.0.0', port: 5173 }])
})
