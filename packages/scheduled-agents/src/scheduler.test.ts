import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { QUOTA_KEPT_MS } from './names.js'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeRun } from '@openagt/agent-driver'
import { checkPath, keepQuota, ownerOfAccount, runHome, startScheduler } from './scheduler.js'
import { readState } from './state.js'
import { removeRepo, testRepo } from './test-repo.js'
import { SPEND_OFFSET, chainStore, settingsAs, settingsIn, type DriverQuota, type Team } from '@openagt/hooks'
import { memoryStore } from '@openagt/hooks/testing'

// Claude's quota, read once and used again for a while: a read spawns the CLI and takes seconds.

test('a reading is used again while it is young, read anew once it is old, and never kept when it could not be made', async () => {
  let reads = 0
  let answer: DriverQuota = { available: true, windows: [] }
  let now = 1_000_000
  const quota = keepQuota(async () => (reads++, answer), () => now)
  await quota()
  now += QUOTA_KEPT_MS - 1
  await quota()
  assert.equal(reads, 1, 'young: used again')
  now += 1
  await quota()
  assert.equal(reads, 2, 'old: read anew')
  answer = { available: false, reason: 'fetch-failed' }
  now += QUOTA_KEPT_MS
  assert.deepEqual(await quota(), answer)
  assert.deepEqual(await quota(), answer)
  assert.equal(reads, 4, 'a reading that could not be made is asked again')
})

test('a stop ends the scheduler after the tick in flight: ticks that outlasted the interval do not wait in a line it has to run first', async () => {
  const repo = await testRepo()
  try {
    // An interval far shorter than a tick, as a slow pull or a check at its limit makes of the real minute.
    const ticks: number[] = []
    const running = startScheduler(repo, { foreground: true, everyMs: 1, log: line => void (line.startsWith('[scheduler] tick') && ticks.push(Date.now())) })
    while (ticks.length < 3) await new Promise(resolve => setTimeout(resolve, 5))
    await new Promise(resolve => setTimeout(resolve, 300))
    const stoppedAt = Date.now()
    process.emit('SIGINT', 'SIGINT')
    await running
    assert.equal(ticks.filter(at => at > stoppedAt).length <= 1, true, `only the tick in flight ends after the stop, not ${ticks.filter(at => at > stoppedAt).length}`)
    assert.equal((await readState(repo)).pid, undefined)
  } finally {
    await removeRepo(repo)
  }
})

test("a check runs with the folders of the commands the plugins' skills name first on its PATH, each once: it runs them by name, as their runs' agents do", () => {
  assert.equal(checkPath({ commandDirs: ['/opt/replies/bin', '/opt/tickets/bin'] }, '/usr/bin:/opt/replies/bin:/bin'), '/opt/replies/bin:/opt/tickets/bin:/usr/bin:/bin')
  assert.equal(checkPath({}, '/usr/bin'), '/usr/bin')
})

test("a run a row's check names goes on where it was started: the project's own in the project, a session with no project that worked on a copy of it in the sessions home", async () => {
  const repo = await testRepo()
  const config = await realpath(await mkdtemp(join(tmpdir(), 'scheduler-sessions-')))
  const before = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = config
  try {
    const home = join(config, 'openagent-sessions')
    await mkdir(home, { recursive: true })
    const own = '2026-12-04T20-00-00-000Z'
    const session = '2026-12-04T20-44-14-819Z'
    await writeRun(repo, { id: own, startedAt: '2026-12-04T20:00:00.000Z', status: 'done' }, [])
    await writeRun(home, { id: session, startedAt: '2026-12-04T20:44:14.819Z', status: 'done' }, [])
    assert.equal(await runHome(repo, own), repo)
    assert.equal(await runHome(repo, session), home)
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await removeRepo(repo)
    await rm(config, { recursive: true, force: true })
  }
})

test("an account's line is its owner's: the team owner's and one from before Team mode are the computer's, a teammate's their own, and with Team mode off every one is the computer's person's", async () => {
  const settings = settingsIn(chainStore([memoryStore()]))
  await settings.set(SPEND_OFFSET, 5)
  await settingsAs(settings, { login: 'rom', owner: false, teamOwner: 'suleiman' }).set(SPEND_OFFSET, -20)
  const team: Team = { on: true, owner: { login: 'Suleiman', id: 1 }, members: [{ login: 'rom', added: '2026-12-01T00:00:00Z' }], sessions: [] }
  const line = (team: Team, owner: string | undefined) => settingsAs(settings, ownerOfAccount(team, owner)).get(SPEND_OFFSET)
  assert.equal(await line(team, undefined), 5)
  assert.equal(await line(team, 'suleiman'), 5)
  assert.equal(await line(team, 'Rom'), -20)
  assert.equal(await line({ ...team, on: false }, 'Rom'), 5)
})
