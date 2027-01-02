import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { makingCopies, testSession } from './support.js'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { test } from 'node:test'
import { copyPath } from '@openagt/sessions/folder'
import { restartedPrompt, findSession, readDiary, inboxPath, recordSession, runnerMark, listenForPause, pausable, PAUSE_SIGNAL, resumePaused, waitingPath, resumeSession, runSession, PAUSED_DETAIL, sweep, readUntimedDiary, removeRepo, testRepo, NOW } from '@openagt/sessions/testing/session'
import { appendInbox, takeInbox, FakeDriver, FOR_RESTART, type Driver, type AgentProviderSession, type DriverStartOptions, type InboxLine } from '@openagt/agent-driver'

// A session paused for an OpenAgent restart (#2452), in this process, on a real repository with the
// agent faked: recorded paused with its copy and what it had not read, kept by the sweep, and
// resumed with the restart said first, still the automation's it was. The same with real
// processes is `restart-process.test.ts`.

// This process is the session's process here: it hears the pause as `agent-runner` does.
listenForPause()

/** An agent that works until asked to stop, and then ends its turn stopped, as agent-driver's drivers do; `said` reaches its inbox while it works. */
function patientDriver(prompted: () => void, said: readonly InboxLine[] = [{ kind: 'message', text: 'Also update the docs.' }]): Driver {
  return {
    id: 'fake',
    start: async (opts: DriverStartOptions): Promise<AgentProviderSession> => {
      const fake = await new FakeDriver({ turns: [{ text: 'Working…' }], agentProviderSessionId: 's-1' }).start(opts)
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

test('a pause stops the turn where it is: the session recorded paused, not stopped, its copy kept, the sweep keeping it, and what reached it waiting behind the restart line; it goes on with both, still the row\'s it was', async () => {
  const repo = await testRepo()
  try {
    let prompted!: () => void
    const started = new Promise<void>(resolve => (prompted = resolve))
    const running = runSession(repo, { prompt: '/work-queue', model: 'opus', driver: patientDriver(() => prompted()), now: () => NOW, ...testSession() })
    await started
    process.kill(process.pid, PAUSE_SIGNAL)
    const outcome = await running
    assert.equal(outcome.status, 'paused')
    assert.equal(outcome.detail, PAUSED_DETAIL)
    assert.deepEqual(outcome.copy, { reclaimed: false, reason: 'paused' })
    assert.ok(existsSync(copyPath(repo, outcome.id)))
    const card = (await findSession(repo, outcome.id))!
    assert.equal(card.status, 'paused')
    assert.deepEqual((await readUntimedDiary(repo, outcome.id)).at(-1), { kind: 'ended', status: 'paused', detail: PAUSED_DETAIL, by: { openagent: 'restart' } }, 'paused by OpenAgent, to start again')

    // The sweep finds it ended and keeps its copy, as it keeps a waiting session's.
    const swept = await sweep(repo, { plugins: makingCopies(), host: runnerMark(card)!.host, isAlive: () => false, now: () => NOW })
    assert.deepEqual(swept.kept, [{ id: outcome.id, reason: 'paused' }])
    assert.ok(existsSync(copyPath(repo, outcome.id)))

    // An automation had resumed it before: it goes on as that automation's.
    const automation = { by: 'nightly', at: '2026-09-16T14:00:00.000Z' }
    await recordSession(repo, { ...card, caller: { ...card.caller, runner: { ...runnerMark(card)!, resumed: automation } } }, (await readDiary(repo, outcome.id)) ?? [])
    let sent: string[] = []
    const going: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Going on.' }], agentProviderSessionId: 's-1' }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    const resumed = await resumeSession(repo, { id: outcome.id, inbox: true, driver: going, now: () => NOW, ...testSession() })
    assert.equal(resumed.status, 'done')
    assert.deepEqual(sent.map(prompt => prompt.split('\n')[0]), [restartedPrompt([]), 'Also update the docs.'], 'the restart first, then what the agent never read, each once')
    assert.deepEqual(await takeInbox(waitingPath(repo, outcome.id)), [])
    assert.deepEqual(runnerMark((await findSession(repo, outcome.id))!)?.resumed, automation, "still the automation's")
  } finally {
    await removeRepo(repo)
  }
})

test("a session paused before its agent's first turn goes on with its own prompt, from whoever gave it: no line says OpenAgent restarted, and its log says OpenAgent paused it to start again", async () => {
  // Session 2026-12-10T16-01-02-132Z: `/update-tickets`, paused before its first turn, went on with the restart line
  // joined to its command, sent as OpenAgent's, and its paused end named no one, so the chat showed the stop.
  const repo = await testRepo()
  try {
    const id = '2026-12-10T16-01-02-132Z'
    // The pause comes as the session begins: its leg is paused before any of its steps.
    process.kill(process.pid, PAUSE_SIGNAL)
    await new Promise(resolve => setTimeout(resolve, 100))
    const first = await runSession(repo, { id, prompt: '/update-tickets', automation: 'update-tickets', model: 'opus', driver: new FakeDriver({ turns: [] }), now: () => NOW, ...testSession() })
    assert.equal(first.status, 'paused')
    assert.deepEqual(await readUntimedDiary(repo, id), [{ kind: 'ended', status: 'paused', detail: PAUSED_DETAIL, by: { openagent: 'restart' } }], 'its agent never had a turn, and OpenAgent paused it')
    const scheduler = { openagent: 'scheduler', automation: 'update-tickets' }
    const parked = await takeInbox(waitingPath(repo, id))
    assert.deepEqual(parked, [{ kind: 'message', text: '/update-tickets', by: scheduler }], 'its own prompt waits, alone')
    for (const line of parked) await appendInbox(waitingPath(repo, id), line)

    let sent: string[] = []
    const going: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Tickets updated.' }], agentProviderSessionId: 's-1' }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    const second = await resumeSession(repo, { id, inbox: true, driver: going, now: () => NOW, ...testSession() })
    assert.equal(second.status, 'done')
    assert.equal(sent.length, 1)
    assert.equal(sent[0]!.split('\n')[0], '/update-tickets')
    assert.ok(!sent[0]!.includes('OpenAgent restarted') && !sent[0]!.includes('earlier conversation'), 'begun as the session would have, not as a turn going on')
    const diary = await readUntimedDiary(repo, id)
    const starts = diary.filter(line => line.kind === 'start')
    assert.deepEqual(starts.map(line => [line['prompt'], line['by']]), [['/update-tickets', scheduler]], "the command, the session's own prompt, the scheduler's")
    assert.deepEqual(diary.filter(line => line.kind === 'notice'), [], 'no earlier conversation said gone: there was none')
  } finally {
    await removeRepo(repo)
  }
})

test('a message to an ended session, paused before its agent took it, waits as it was said: the session goes on with it, not with the restart', async () => {
  const repo = await testRepo()
  try {
    const id = '2026-12-10T17-01-02-132Z'
    const driver = (sent: string[] = []): Driver => ({
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ respond: prompt => (sent.push(prompt), { text: 'Done.' }), agentProviderSessionId: 's-1' }).start(opts)
        return fake
      },
    })
    assert.equal((await runSession(repo, { id, prompt: 'Fix the parser.', model: 'opus', driver: driver(), now: () => NOW, ...testSession() })).status, 'done')
    process.kill(process.pid, PAUSE_SIGNAL)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal((await resumeSession(repo, { id, text: 'And its docs.', driver: driver(), now: () => NOW, ...testSession() })).status, 'paused')
    const parked = await takeInbox(waitingPath(repo, id))
    assert.deepEqual(parked.map(line => line.kind === 'message' && line.text), ['And its docs.'])
  } finally {
    await removeRepo(repo)
  }
})

test('messages queued for after the turn outlive two restarts in a row: paused again before the session sent them, they wait for it again', async () => {
  // Session 2026-12-06T02-39-14-231Z: two messages queued with ⌘Enter, a restart, and a second one while the
  // session went on with the restart line; the two were in no prompt, the inbox, nor the waiting file after it.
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
    const first = await pausedWhile(driver => runSession(repo, { prompt: 'Fix the cache', model: 'opus', driver, now: () => NOW, ...testSession() }), queuedLines)
    assert.equal(first.status, 'paused')
    const texts = (lines: readonly InboxLine[]) => lines.map(line => (line.kind === 'message' ? line.text.split('\n')[0] : line.kind))
    const parked = await takeInbox(waitingPath(repo, first.id))
    assert.deepEqual(texts(parked), [restartedPrompt([]), 'Task one', 'Task two'])
    for (const line of parked) await appendInbox(waitingPath(repo, first.id), line)

    // Back, it goes on with the restart line, the two queued behind it; a second restart pauses that first prompt.
    const second = await pausedWhile(driver => resumeSession(repo, { id: first.id, inbox: true, driver, now: () => NOW, ...testSession() }), [])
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
        const fake = await new FakeDriver({ turns: [{ text: 'Going on.' }, { text: 'One done.' }, { text: 'Two done.' }], agentProviderSessionId: 's-1' }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    assert.equal((await resumeSession(repo, { id: first.id, inbox: true, driver: going, now: () => NOW, ...testSession() })).status, 'done')
    assert.deepEqual(sent.map(prompt => prompt.split('\n')[0]), [restartedPrompt([]), 'Task one', 'Task two'])
  } finally {
    await removeRepo(repo)
  }
})

/** An agent provider that names sessions: its naming session (no tools, `title.ts`) answers through `name`, its session's through `run`. */
function naming(name: (opts: DriverStartOptions, prompt: string) => Promise<string>, run: (opts: DriverStartOptions) => Promise<AgentProviderSession>, asked: string[] = []): Driver {
  return {
    id: 'fake',
    namingModel: 'haiku',
    start: async opts => {
      if (!opts.noTools) return run(opts)
      const fake = await new FakeDriver({}).start(opts)
      return {
        ...fake,
        prompt: async text => {
          asked.push(text)
          const said = await name(opts, text)
          if (opts.signal?.aborted) throw new Error('the naming session was ended')
          return { text: said }
        },
        dispose: () => fake.dispose(),
      }
    },
  }
}

test('a bare command paused in its first turn is named from the report of the leg that goes on with the work, once', async () => {
  // Session 2026-12-08T15-31-51-230Z: `/work-queue` paused a minute in, went on after the update, built the
  // fix and opened its pull request, and was still called "/work-queue": only its first leg named from a report.
  const repo = await testRepo()
  try {
    const asked: string[] = []
    let prompted!: () => void
    const started = new Promise<void>(resolve => (prompted = resolve))
    const patient = patientDriver(() => prompted(), [])
    const running = runSession(repo, { prompt: '/work-queue', model: 'opus', driver: naming(async () => 'Not asked', opts => patient.start(opts), asked), now: () => NOW, ...testSession() })
    await started
    process.kill(process.pid, PAUSE_SIGNAL)
    const first = await running
    assert.equal(first.status, 'paused')
    assert.equal((await findSession(repo, first.id))?.title, undefined)
    assert.equal(asked.length, 0, 'a pause is no report of the work')

    const report = 'Pressing ↑ now brings back an earlier message with the caret at its start; it is in pull request #2596.'
    const going = naming(async () => 'Up-arrow caret at start', opts => new FakeDriver({ turns: [{ text: report }], agentProviderSessionId: 's-1' }).start(opts), asked)
    const second = await resumeSession(repo, { id: first.id, inbox: true, driver: going, now: () => NOW, ...testSession() })
    assert.equal(second.status, 'done')
    assert.equal((await findSession(repo, first.id))?.title, 'Up-arrow caret at start')
    assert.equal(asked.length, 1)
    assert.ok(asked[0]!.includes(`--------\n${report}\n--------`), 'named from what the leg that did the work reported')
    const kinds = (await readUntimedDiary(repo, first.id)).map(line => line.kind)
    assert.ok(kinds.lastIndexOf('title') < kinds.lastIndexOf('ended'))

    // Named, a later leg does not name it again.
    await resumeSession(repo, { id: first.id, text: 'Thanks.', driver: going, now: () => NOW, ...testSession() })
    assert.equal(asked.length, 1)
  } finally {
    await removeRepo(repo)
  }
})

test('a pause that comes while a bare command is named from its report does not cut the naming: the session ends done, named', async () => {
  // Session 2026-12-08T14-27-52-026Z: `/plan-tickets` ended done as an update paused the sessions; its naming was
  // asked, cut 0.16 s later, and no leg came after to name it.
  const repo = await testRepo()
  try {
    const paused = (opts: DriverStartOptions) =>
      new Promise<void>(resolve => {
        process.once(PAUSE_SIGNAL, () => setImmediate(resolve))
        process.kill(process.pid, PAUSE_SIGNAL)
        void opts
      })
    const driver = naming(
      async opts => (await paused(opts), 'Queued plan requests'),
      opts => new FakeDriver({ turns: [{ text: 'I put requests for new plans for two tickets on the queue.' }] }).start(opts),
    )
    const session = await runSession(repo, { prompt: '/plan-tickets', model: 'opus', driver, now: () => NOW, ...testSession() })
    assert.equal(session.status, 'done')
    assert.equal((await findSession(repo, session.id))?.title, 'Queued plan requests')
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

test('the sessions a restart paused go on, each once, with what waits for it: of this computer, and paused, alone', async () => {
  const repo = await testRepo()
  try {
    const here = 'this-box'
    const card = (id: string, status: 'paused' | 'done', host: string) => ({ id, startedAt: '2026-09-16T14:01:00.000Z', status, endedAt: '2026-09-16T14:02:00.000Z', intent: 'go', driver: 'fake', caller: { runner: { host, pid: 1 } } })
    await recordSession(repo, card('mine', 'paused', here), [])
    await recordSession(repo, card('ended', 'done', here), [])
    await recordSession(repo, card('theirs', 'paused', 'other-box'), [])
    const asked: unknown[] = []
    const resumed = await resumePaused([repo], { host: here, resume: async (dir, session) => (asked.push([dir, session]), { id: session.id }) })
    assert.deepEqual(resumed, ['mine'])
    assert.deepEqual(asked, [[repo, { id: 'mine', inbox: true }]])
  } finally {
    await removeRepo(repo)
  }
})
