import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { worktreePath } from '@openagt/git-branches'
import { FOR_RESTART, restartedPrompt, type Driver, type DriverSession, type DriverStartOptions, type InboxLine } from '@openagt/hooks'
import { appendInbox, takeInbox } from '../inbox.js'
import { FakeDriver } from '../fake.js'
import { findRun, readDiary } from '../record-store.js'
import { inboxPath } from './live-card.js'
import { recordRun, runnerMark } from './records.js'
import { listenForPause, pausable, PAUSE_SIGNAL, resumePaused } from './restart.js'
import { waitingPath } from './run-lock.js'
import { resumeRun, runCommand } from './run.js'
import { PAUSED_DETAIL } from './session.js'
import { sweep } from './sweep.js'
import { readUntimedDiary, removeRepo, testRepo } from './test-repo.js'
import { NOW, testModules } from './run-test-support.js'

// A run paused for an OpenAgent restart (#2452), in this process, on a real repository with the
// agent faked: recorded paused with its checkout and what it had not read, kept by the sweep, and
// resumed with the restart said first, still the scheduler's row's it was. The same with real
// processes is `restart-process.test.ts`.

// This process is the run's process here: it hears the pause as `agent-runner` does.
listenForPause()

/** An agent that works until asked to stop, and then ends its turn stopped, as agent-driver's drivers do; `said` reaches its inbox while it works. */
function patientDriver(prompted: () => void, said: readonly InboxLine[] = [{ kind: 'message', text: 'Also update the docs.' }]): Driver {
  return {
    id: 'fake',
    start: async (opts: DriverStartOptions): Promise<DriverSession> => {
      const fake = await new FakeDriver({ turns: [{ text: 'Working…' }], sessionId: 's-1' }).start(opts)
      return {
        id: fake.id,
        cwd: fake.cwd,
        ...(fake.log ? { log: fake.log } : {}),
        prompt: async (text, promptOpts) => {
          const turn = await fake.prompt(text, promptOpts)
          for (const line of said) await appendInbox(inboxPath(opts.cwd), line)
          prompted()
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('no pause within 5s')), 5000)
            opts.stop!.addEventListener('abort', () => (clearTimeout(timer), resolve({ ...turn, stopped: true })), { once: true })
          })
        },
        dispose: () => fake.dispose(),
      }
    },
  }
}

test('a pause stops the turn where it is: the run recorded paused, not stopped, its checkout kept, the sweep keeping it, and what reached it waiting behind the restart line; it goes on with both, still the row\'s it was', async () => {
  const repo = await testRepo()
  try {
    let prompted!: () => void
    const started = new Promise<void>(resolve => (prompted = resolve))
    const running = runCommand(repo, { prompt: '/work-queue', model: 'opus', driver: patientDriver(() => prompted()), now: () => NOW, modules: testModules() })
    await started
    process.kill(process.pid, PAUSE_SIGNAL)
    const outcome = await running
    assert.equal(outcome.status, 'paused')
    assert.equal(outcome.detail, PAUSED_DETAIL)
    assert.deepEqual(outcome.checkout, { reclaimed: false, reason: 'paused' })
    assert.ok(existsSync(worktreePath(repo, outcome.id)))
    const card = (await findRun(repo, outcome.id))!
    assert.equal(card.status, 'paused')
    assert.deepEqual((await readUntimedDiary(repo, outcome.id)).at(-1), { kind: 'ended', status: 'paused', detail: PAUSED_DETAIL, by: { openagent: 'restart' } }, 'paused by OpenAgent, to start again')

    // The sweep finds it ended and keeps its checkout, as it keeps a waiting run's.
    const swept = await sweep(repo, { host: runnerMark(card)!.host, isAlive: () => false, now: () => NOW })
    assert.deepEqual(swept.kept, [{ id: outcome.id, reason: 'paused' }])
    assert.ok(existsSync(worktreePath(repo, outcome.id)))

    // A scheduler's row had resumed it before: it goes on as that row's.
    const row = { by: 'nightly', at: '2026-09-16T14:00:00.000Z' }
    await recordRun(repo, { ...card, caller: { ...card.caller, runner: { ...runnerMark(card)!, resumed: row } } }, (await readDiary(repo, outcome.id)) ?? [])
    let sent: string[] = []
    const going: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Going on.' }], sessionId: 's-1' }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    const resumed = await resumeRun(repo, { id: outcome.id, inbox: true, driver: going, now: () => NOW, modules: testModules() })
    assert.equal(resumed.status, 'done')
    assert.deepEqual(sent.map(prompt => prompt.split('\n')[0]), [restartedPrompt([]), 'Also update the docs.'], 'the restart first, then what the agent never read, each once')
    assert.deepEqual(await takeInbox(waitingPath(repo, outcome.id)), [])
    assert.deepEqual(runnerMark((await findRun(repo, outcome.id))!)?.resumed, row, "still the row's")
  } finally {
    await removeRepo(repo)
  }
})

test('messages queued for after the turn outlive two restarts in a row: paused again before the run sent them, they wait for it again', async () => {
  // Session 2026-12-06T02-39-14-231Z: two messages queued with ⌘Enter, a restart, and a second one while the
  // run went on with the restart line; the two were in no prompt, the inbox, nor the waiting file after it.
  const repo = await testRepo()
  try {
    const queuedLines: InboxLine[] = [
      { kind: 'message', text: 'Task one', id: 'q1', later: true },
      { kind: 'message', text: 'Task two', id: 'q2', later: true },
    ]
    const pausedWhile = async (start: (driver: Driver) => Promise<{ id: string; status: string }>, said: readonly InboxLine[]) => {
      let prompted!: () => void
      const started = new Promise<void>(resolve => (prompted = resolve))
      const running = start(patientDriver(() => prompted(), said))
      await started
      process.kill(process.pid, PAUSE_SIGNAL)
      return running
    }
    const first = await pausedWhile(driver => runCommand(repo, { prompt: 'Fix the cache', model: 'opus', driver, now: () => NOW, modules: testModules() }), queuedLines)
    assert.equal(first.status, 'paused')
    const texts = (lines: readonly InboxLine[]) => lines.map(line => (line.kind === 'message' ? line.text.split('\n')[0] : line.kind))
    const parked = await takeInbox(waitingPath(repo, first.id))
    assert.deepEqual(texts(parked), [restartedPrompt([]), 'Task one', 'Task two'])
    for (const line of parked) await appendInbox(waitingPath(repo, first.id), line)

    // Back, it goes on with the restart line, the two queued behind it; a second restart pauses that first prompt.
    const second = await pausedWhile(driver => resumeRun(repo, { id: first.id, inbox: true, driver, now: () => NOW, modules: testModules() }), [])
    assert.equal(second.status, 'paused')
    const again = await takeInbox(waitingPath(repo, first.id))
    assert.deepEqual(texts(again), [restartedPrompt([]), 'Task one', 'Task two'], 'the two never sent wait again, behind the new restart line')
    assert.ok(again.slice(1).every(line => line.kind === 'message' && line.later === true), 'still queued for after the turn')
    for (const line of again) await appendInbox(waitingPath(repo, first.id), line)

    // Back once more, nothing stopping it: each is sent, once, in order.
    let sent: string[] = []
    const going: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Going on.' }, { text: 'One done.' }, { text: 'Two done.' }], sessionId: 's-1' }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    assert.equal((await resumeRun(repo, { id: first.id, inbox: true, driver: going, now: () => NOW, modules: testModules() })).status, 'done')
    assert.deepEqual(sent.map(prompt => prompt.split('\n')[0]), [restartedPrompt([]), 'Task one', 'Task two'])
  } finally {
    await removeRepo(repo)
  }
})

test('a pause that came while no turn ran pauses the next as it begins, and that one alone', async () => {
  process.kill(process.pid, PAUSE_SIGNAL)
  await new Promise(resolve => setTimeout(resolve, 100))
  const first = new AbortController()
  pausable(first)()
  assert.equal(first.signal.reason, FOR_RESTART)
  const next = new AbortController()
  pausable(next)()
  assert.equal(next.signal.aborted, false)
})

test('the runs a restart paused go on, each once, with what waits for it: of this computer, and paused, alone', async () => {
  const repo = await testRepo()
  try {
    const here = 'this-box'
    const card = (id: string, status: 'paused' | 'done', host: string) => ({ id, startedAt: '2026-09-16T14:01:00.000Z', status, endedAt: '2026-09-16T14:02:00.000Z', intent: 'go', driver: 'fake', caller: { runner: { host, pid: 1 } } })
    await recordRun(repo, card('mine', 'paused', here), [])
    await recordRun(repo, card('ended', 'done', here), [])
    await recordRun(repo, card('theirs', 'paused', 'other-box'), [])
    const asked: unknown[] = []
    const resumed = await resumePaused([repo], { host: here, resume: async (dir, run) => (asked.push([dir, run]), { id: run.id }) })
    assert.deepEqual(resumed, ['mine'])
    assert.deepEqual(asked, [[repo, { id: 'mine', inbox: true }]])
  } finally {
    await removeRepo(repo)
  }
})
