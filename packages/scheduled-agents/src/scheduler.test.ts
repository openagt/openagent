import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isPidAlive } from '@openagt/agent-driver'
import { writeRun } from '@openagt/sessions'
import { memorySettings } from '@openagt/plugins/testing'
import { picksSettings } from './picks.js'
import { checkPath, runHome, startScheduler } from './scheduler.js'
import { readState, switcherOf, updateState, withSwitchedOn } from './state.js'
import { removeRepo, testRepo, writeSkill } from './test-repo.js'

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

test("a row's signal has its check run at once, not once its check-every is over; it ends with the scheduler", async () => {
  const repo = await testRepo()
  const { of } = picksSettings
  const settings = memorySettings()
  picksSettings.of = async () => settings
  try {
    // The check notes that it ran; the signal prints once it did for the tick and for the first look between ticks.
    await writeSkill(repo, 'reply', `schedule:
  each: true
  when: echo ran >> ../checks; echo '[]'
  check-every: 59s
  signal: echo $$ > ../pid; while [ "$(wc -l < ../checks 2>/dev/null || echo 0)" -lt 2 ]; do sleep 0.05; done; echo came; read -r line
`)
    await updateState(repo, s => withSwitchedOn(s, 'reply', new Date(), switcherOf()))
    const read = (name: string): Promise<string> => readFile(join(repo, '..', name), 'utf8').catch(() => '')
    const running = startScheduler(repo, { foreground: true })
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
    picksSettings.of = of
    await removeRepo(repo)
  }
})

test("a check runs with the folders of the commands the plugins' skills name first on its PATH, each once: it runs them by name, as their runs' agents do", () => {
  assert.equal(checkPath({ commandDirs: ['/opt/replies/bin', '/opt/tickets/bin'] }, '/usr/bin:/opt/replies/bin:/bin'), '/opt/replies/bin:/opt/tickets/bin:/usr/bin:/bin')
  assert.equal(checkPath({}, '/usr/bin'), '/usr/bin')
})

test("a run a row's check names goes on where it was started: the project's own in the project, a session with no project that worked on a copy of it in the sessions home, another project's in that project", async () => {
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
    await writeRun(repo, { id: own, startedAt: '2026-12-04T20:00:00.000Z', status: 'done' }, [])
    await writeRun(home, { id: session, startedAt: '2026-12-04T20:44:14.819Z', status: 'done' }, [])
    const elsewhere = '2026-12-13T12-30-59-325Z'
    await writeRun(other, { id: elsewhere, startedAt: '2026-12-13T12:30:59.325Z', status: 'done', caller: { runner: { repos: [{ name: 'repo', from: repo }] } } }, [], { projects: async () => [repo, other] })
    assert.equal(await runHome(repo, own), repo)
    assert.equal(await runHome(repo, session), home)
    assert.equal(await runHome(repo, elsewhere), other, 'its own project, where its record and its lock are')
  } finally {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = before
    await removeRepo(repo)
    await removeRepo(other)
    await rm(config, { recursive: true, force: true })
  }
})

