import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isPidAlive } from '@openagt/agent-driver'
import { accountsPath, writeSession } from '@openagt/sessions'
import { fakePlugins, memorySettings } from '@openagt/plugins/testing'
import { agentAccounts, agentReady, checkPath, hasDied, mayGoOnByItself, sessionHome, runScheduler } from './scheduler.js'
import { DEFAULT_STATE, readState, switcherOf, updateState, withSwitchedOn, type KeptState, type State } from './state.js'
import { removeRepo, testRepo, writeSkill } from './testing.js'

test('a stop ends the scheduler after the tick in flight: ticks that outlasted the interval do not wait in a line it has to run first', async () => {
  const repo = await testRepo()
  try {
    // An interval far shorter than a tick, as a slow pull or a check at its limit makes of the real minute.
    const ticks: number[] = []
    const running = runScheduler(repo, { plugins: fakePlugins() }, { everyMs: 1, log: line => void (line.startsWith('[scheduler] tick') && ticks.push(Date.now())) })
    while (ticks.length < 3) await new Promise(resolve => setTimeout(resolve, 5))
    await new Promise(resolve => setTimeout(resolve, 300))
    const stoppedAt = Date.now()
    process.emit('SIGINT', 'SIGINT')
    await running
    assert.equal(ticks.filter(at => at > stoppedAt).length <= 1, true, `only the tick in flight ends after the stop, not ${ticks.filter(at => at > stoppedAt).length}`)
    assert.equal((await readState(repo, undefined)).pid, undefined)
  } finally {
    await removeRepo(repo)
  }
})

test("an automation whose session was deleted waits for its next time all the same: its last start is kept apart from the session's record", async () => {
  const repo = await testRepo()
  const settings = memorySettings()
  try {
    // One that were asked would find no work: no agent starts here.
    await writeSkill(repo, 'nightly', "schedule:\n  every: 1d\n  when: echo '[]'\n")
    await updateState(repo, settings, (s): KeptState => ({ ...withSwitchedOn(s, 'nightly', new Date(), switcherOf()), starts: { nightly: new Date(Date.now() - 3_600_000).toISOString() } }))
    let ticked = false
    const running = runScheduler(repo, { plugins: fakePlugins(), settings }, { log: line => void (ticked ||= line.startsWith('[scheduler] tick')) })
    while (!ticked) await new Promise(resolve => setTimeout(resolve, 5))
    process.emit('SIGINT', 'SIGINT')
    await running
    assert.deepEqual((await readState(repo, settings)).lastTick?.decisions.find(d => d.automation === 'nightly'), { automation: 'nightly', outcome: 'not due (last start 1h ago, every 1d)' })
  } finally {
    await removeRepo(repo)
  }
})

test('a scheduler whose project is moved or deleted ends, and does not make its folder again', async () => {
  const repo = await testRepo()
  try {
    let ticks = 0
    const running = runScheduler(repo, { plugins: fakePlugins() }, { everyMs: 500, log: line => void (line.startsWith('[scheduler] tick') && ticks++) })
    while (ticks < 1) await new Promise(resolve => setTimeout(resolve, 5))
    // Between two ticks: one under way writes its state a last time.
    await removeRepo(repo)
    await running
    assert.equal(existsSync(repo), false)
  } finally {
    await removeRepo(repo)
  }
})

test("a scheduler has died when it is on and its process is gone, not when it was stopped, never started or runs", async () => {
  const repo = await testRepo()
  const died = async (state: Partial<State>): Promise<boolean> => (await updateState(repo, undefined, () => ({ ...DEFAULT_STATE, ...state })), hasDied(repo, undefined))
  try {
    // No process has this one: it is past the most a pid can be.
    const gone = 2 ** 22 + 1
    assert.deepEqual([await died({ on: true, pid: gone }), await died({ on: true, pid: process.pid }), await died({ on: true }), await died({ on: false, pid: gone })], [true, false, false, false])
  } finally {
    await removeRepo(repo)
  }
})

test("an automation's signal has its check run at once, not once its check-every is over; it ends with the scheduler", async () => {
  const repo = await testRepo()
  const settings = memorySettings()
  try {
    // The check notes that it ran; the signal prints once it did for the tick and for the first look between ticks.
    await writeSkill(repo, 'reply', `schedule:
  each: true
  when: echo ran >> ../checks; echo '[]'
  check-every: 59s
  signal: echo $$ > ../pid; while [ "$(wc -l < ../checks 2>/dev/null || echo 0)" -lt 2 ]; do sleep 0.05; done; echo came; read -r line
`)
    await updateState(repo, settings, s => withSwitchedOn(s, 'reply', new Date(), switcherOf()))
    const read = (name: string): Promise<string> => readFile(join(repo, '..', name), 'utf8').catch(() => '')
    const running = runScheduler(repo, { plugins: fakePlugins(), settings })
    const by = Date.now() + 30_000
    while ((await read('checks')).split('\n').length - 1 < 3 && Date.now() < by) await new Promise(resolve => setTimeout(resolve, 20))
    process.emit('SIGINT', 'SIGINT')
    await running
    assert.equal(await read('checks'), 'ran\nran\nran\n')
    const pid = Number(await read('pid'))
    assert.ok(pid > 0)
    while (isPidAlive(pid) && Date.now() < by) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(isPidAlive(pid), false)
  } finally {
    await removeRepo(repo)
  }
})

test("each agent has the accounts of its own list: a row on OpenCode is not held back by Claude Code's", async () => {
  const limited = Date.now() + 60_000
  await mkdir(dirname(accountsPath('claude')), { recursive: true })
  await writeFile(accountsPath('claude'), JSON.stringify({ accounts: [{ name: 'This computer', limitedUntil: limited }] }))
  try {
    assert.deepEqual((['claude-code', 'codex', 'opencode'] as const).map(agent => agentAccounts(agent).map(account => account.limitedUntil)), [[limited], [undefined], [undefined]])
  } finally {
    await rm(accountsPath('claude'), { force: true })
  }
})

test('an agent whose plugin is off cannot start a session, and says to switch it on', async () => {
  assert.deepEqual(await agentReady(fakePlugins(), '/repo', 'opencode'), { problems: ['OpenCode is switched off: switch its plugin on in Settings › Plugins.'], warnings: [] })
})

test('an ended session may not go on by itself on an agent that cannot start, or that OpenAgent does not know, and says why', async () => {
  const card = (driver: string) => ({ id: '2026-12-12T10-00-00-000Z', startedAt: '2026-12-12T10:00:00.000Z', status: 'done' as const, driver })
  assert.deepEqual(await mayGoOnByItself('/repo', card('opencode'), { plugins: fakePlugins() }), { reason: 'not ready: OpenCode is switched off: switch its plugin on in Settings › Plugins.', held: 'not-ready' })
  assert.deepEqual(await mayGoOnByItself('/repo', card('another'), { plugins: fakePlugins() }), { reason: 'the session runs on another, which OpenAgent cannot start' })
})

test("a check runs with the folders of the commands the plugins' skills name first on its PATH, each once: it runs them by name, as their sessions' agents do", () => {
  assert.equal(checkPath({ commandDirs: ['/opt/replies/bin', '/opt/tickets/bin'] }, '/usr/bin:/opt/replies/bin:/bin'), '/opt/replies/bin:/opt/tickets/bin:/usr/bin:/bin')
  assert.equal(checkPath({}, '/usr/bin'), '/usr/bin')
})

test("a session an automation's check names goes on where it was started: the project's own in the project, a session with no project that worked on a copy of it in the sessions home, another project's in that project", async () => {
  const repo = await testRepo()
  const other = await testRepo()
  const config = await realpath(await mkdtemp(join(tmpdir(), 'scheduler-sessions-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = config
  try {
    const home = join(config, 'openagent-sessions')
    await mkdir(home, { recursive: true })
    const own = '2026-12-04T20-00-00-000Z'
    const session = '2026-12-04T20-44-14-819Z'
    await writeSession(repo, { id: own, startedAt: '2026-12-04T20:00:00.000Z', status: 'done' }, [])
    await writeSession(home, { id: session, startedAt: '2026-12-04T20:44:14.819Z', status: 'done' }, [])
    const elsewhere = '2026-12-13T12-30-59-325Z'
    await writeSession(other, { id: elsewhere, startedAt: '2026-12-13T12:30:59.325Z', status: 'done', caller: { runner: { repos: [{ name: 'repo', from: repo }] } } }, [], { projects: async () => [repo, other] })
    assert.equal(await sessionHome(repo, own), repo)
    assert.equal(await sessionHome(repo, session), home)
    assert.equal(await sessionHome(repo, elsewhere), other, 'its own project, where its record and its lock are')
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await removeRepo(repo)
    await removeRepo(other)
    await rm(config, { recursive: true, force: true })
  }
})

