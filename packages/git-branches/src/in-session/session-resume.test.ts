import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { testSession } from './support.js'
import { test } from 'node:test'
import { readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appendInbox, takeInbox, FakeDriver, promptSent, splitParts, type Driver, type AgentProviderSession, type DriverModel, type DriverPromptOptions, type DriverStartOptions, type PartLength, type PromptLine } from '@openagt/agent-driver'
import { appendDiary, findSession, readDiary, inboxPath, acquireSessionLock, releaseSessionLock, waitingPath, resumeSession, runSession, AFRESH_NOTICE, earlierWorkLine, NO_LEVEL_LINE, PUBLISH_LINES, STOPPED_DETAIL, recordSession, runnerMark, readUntimedDiary, removeRepo, testRepo, NOW, fakeGitHost, fakeAccounts, wrap, QUESTION, committingDriver, ticking, type GitHost } from '@openagt/sessions/testing/session'
import { defineModule, enabledSetting, settingsIn } from '@openagt/plugins'
import { localStore } from '@openagt/local-data'
import { copyPath } from '@openagt/sessions/folder'
import type { SessionPlugin } from '@openagt/sessions/plugin'


// A session after its first turn, on a real repository with the agent faked: stopped by a signal, ended
// waiting and resumed with the answer, continued in a fresh conversation, the lines its inbox holds,
// a level changed on the way, and the lock that keeps two processes of one session apart. The session's
// start is in `session.test.ts`.

/** An agent that works until it is stopped: `on` names the signal it ends on, the stop or the kill. */
function patientDriver(on: 'stop' | 'signal', prompted: () => void): Driver {
  return {
    id: 'fake',
    start: async (opts: DriverStartOptions): Promise<AgentProviderSession> => {
      const fake = await new FakeDriver({ turns: [{ text: 'Working…' }] }).start(opts)
      return {
        id: fake.id,
        cwd: fake.cwd,
        ...(fake.log ? { log: fake.log } : {}),
        prompt: async (text, promptOpts) => {
          const turn = await fake.prompt(text, promptOpts)
          prompted()
          // A bound wait: nothing else holds the event loop open while the signal is in flight.
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('no signal within 5s')), 5000)
            // Asked to stop, the agent ends its turn as stopped, as agent-driver's drivers do.
            if (on === 'stop') opts.stop!.addEventListener('abort', () => (clearTimeout(timer), resolve({ ...turn, stopped: true })), { once: true })
            opts.signal!.addEventListener('abort', () => (clearTimeout(timer), reject(new Error('fake prompt aborted'))), { once: true })
          })
        },
        dispose: () => fake.dispose(),
      }
    },
  }
}

test('a signal to the session\'s process stops it: the agent asked to end its turn, the session recorded `stopped`, the copy kept for its next message', async () => {
  const repo = await testRepo()
  try {
    let prompted!: () => void
    const started = new Promise<void>(resolve => (prompted = resolve))
    const running = runSession(repo, { prompt: '/work-queue', model: 'opus', driver: patientDriver('stop', () => prompted()), now: () => NOW, ...testSession() })
    await started
    const pressed = Date.now()
    process.kill(process.pid, 'SIGINT') // what a dashboard's Stop sends; this test's own process has the session's handler
    const outcome = await running
    assert.ok(Date.now() - pressed < 4000, 'stopped by the agent, not by a timeout')
    assert.equal(outcome.status, 'stopped')
    assert.equal(outcome.detail, STOPPED_DETAIL)
    assert.deepEqual(outcome.copy, { reclaimed: false, reason: 'next-message' })
    const card = await findSession(repo, outcome.id)
    assert.equal(card?.status, 'stopped')
    const diary = await readUntimedDiary(repo, outcome.id)
    assert.deepEqual(diary.find(l => l.kind === 'said'), { kind: 'said', text: 'Working…' })
    assert.deepEqual(diary.at(-1), { kind: 'ended', status: 'stopped', detail: STOPPED_DETAIL })
  } finally {
    await removeRepo(repo)
  }
})

test('a second signal ends an agent that does not stop: the session killed, the session still recorded `stopped`', async () => {
  const repo = await testRepo()
  try {
    let prompted!: () => void
    const started = new Promise<void>(resolve => (prompted = resolve))
    const running = runSession(repo, { prompt: '/work-queue', model: 'opus', driver: patientDriver('signal', () => prompted()), now: () => NOW, ...testSession() })
    await started
    const pressed = Date.now()
    process.kill(process.pid, 'SIGINT')
    await new Promise(resolve => setTimeout(resolve, 100))
    process.kill(process.pid, 'SIGINT')
    const outcome = await running
    assert.ok(Date.now() - pressed < 4000, 'killed by the second signal, not by a timeout')
    assert.equal(outcome.status, 'stopped')
  } finally {
    await removeRepo(repo)
  }
})

/** Ends when the session asks its agent to stop. A bound wait: nothing else holds the event loop open while the signal is in flight. */
function askedToStop(opts: DriverStartOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no signal within 5s')), 5000)
    opts.stop!.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true })
  })
}

test('a session stopped before its agent took its prompt, continued with a message, hands the agent its prompt first and the message after it, as one prompt', async () => {
  const repo = await testRepo()
  try {
    // Stopped while its agent provider starts: no prompt was ever sent.
    let starting!: () => void
    const started = new Promise<void>(resolve => (starting = resolve))
    const slow: Driver = {
      id: 'fake',
      start: async opts => {
        starting()
        await askedToStop(opts)
        return new FakeDriver({ turns: [] }).start(opts)
      },
    }
    const running = runSession(repo, { prompt: 'Redesign the checkout page', driver: slow, now: () => NOW, ...testSession() })
    await started
    process.kill(process.pid, 'SIGINT')
    const first = await running
    assert.equal(first.status, 'stopped')
    assert.deepEqual((await readUntimedDiary(repo, first.id)).map(l => l.kind), ['ended'], 'the agent never had a turn')

    let sent: string[] = []
    const going: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Redesigned.' }] }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    const second = await resumeSession(repo, { id: first.id, text: 'Use the new colours', driver: going, now: () => NOW, ...testSession() })
    assert.equal(second.status, 'done')
    assert.deepEqual(sent, [promptSent('Redesign the checkout page\n\nUse the new colours', {})], 'no earlier conversation said gone: it had none')
  } finally {
    await removeRepo(repo)
  }
})

test('a message a stopped session never read is not sent when the session is continued: the person has it back to send again', async () => {
  const repo = await testRepo()
  try {
    let prompted!: () => void
    const started = new Promise<void>(resolve => (prompted = resolve))
    // Its work left uncommitted, so the stopped session keeps its copy, and a message sent for after its turn waits there.
    const working: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Working…' }] }).start(opts)
        return {
          id: fake.id,
          cwd: fake.cwd,
          ...(fake.log ? { log: fake.log } : {}),
          prompt: async (text, promptOpts) => {
            const turn = await fake.prompt(text, promptOpts)
            await writeFile(join(opts.cwd, 'notes.txt'), 'half done\n')
            await appendInbox(inboxPath(opts.cwd), { kind: 'message', text: 'and add a test', id: 'm1', later: true })
            prompted()
            await askedToStop(opts)
            return { ...turn, stopped: true }
          },
          dispose: () => fake.dispose(),
        }
      },
    }
    const running = runSession(repo, { prompt: '/work-queue', driver: working, now: () => NOW, ...testSession() })
    await started
    process.kill(process.pid, 'SIGINT')
    const first = await running
    assert.equal(first.status, 'stopped')

    let sent: string[] = []
    const going: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Going on.' }, { text: 'Added a test.' }] }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    const second = await resumeSession(repo, { id: first.id, text: 'go on', driver: going, now: () => NOW, ...testSession() })
    assert.equal(second.status, 'done')
    assert.deepEqual(sent.map(prompt => prompt.split('\n')[0]), ['go on'])
  } finally {
    await removeRepo(repo)
  }
})

test('what was said to a session while none of its processes worked goes on in the order it came; on its question, a message queued for later waits behind the answer', async () => {
  const repo = await testRepo()
  try {
    const first = await runSession(repo, { prompt: '/work-queue', driver: new FakeDriver({ turns: [{ text: QUESTION }], agentProviderSessionId: 's-ask' }), now: () => NOW, ...testSession() })
    assert.equal(first.status, 'waiting')
    const waiting = waitingPath(repo, first.id)
    // Queued for later while the question waits: nothing goes on with it alone.
    await appendInbox(waiting, { kind: 'message', text: 'and the docs', id: 'm1', later: true })
    const idle = await resumeSession(repo, { id: first.id, inbox: true, driver: new FakeDriver({}), now: () => NOW, ...testSession() })
    assert.equal(idle.status, 'waiting')
    assert.equal((await findSession(repo, first.id))?.status, 'waiting', 'the question still waits')
    // The answer comes: it goes first, the queued message after it, then what came after both.
    await appendInbox(waiting, { kind: 'answer', question: 'Ship it?', answer: 'Approve' })
    await appendInbox(waiting, { kind: 'message', text: 'then the tests', id: 'm2', later: true })
    let sent: string[] = []
    const going: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Shipped.' }], agentProviderSessionId: 's-ask' }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    const second = await resumeSession(repo, { id: first.id, inbox: true, driver: going, now: () => NOW, ...testSession() })
    assert.equal(second.status, 'done')
    assert.deepEqual(sent.map(prompt => prompt.split('\n')[0]), ['You paused to ask: "Ship it?". The user chose: Approve. Continue with that decision.', 'and the docs', 'then the tests'])
    assert.deepEqual(await takeInbox(waiting), [], 'all taken')
  } finally {
    await removeRepo(repo)
  }
})

test('a session whose last turn asked ends waiting and keeps its copy; the answer resumes the same session, which then ends done and keeps it for the next', async () => {
  const repo = await testRepo()
  try {
    // First session: the agent asks. Second session, resumed by the recorded id: it finishes.
    const asking = new FakeDriver({ turns: [{ text: QUESTION }], agentProviderSessionId: 's-ask' })
    const first = await runSession(repo, { prompt: '/work-queue', model: 'opus', driver: asking, host: 'this-box', pid: 4242, now: () => NOW, ...testSession() })
    assert.equal(first.status, 'waiting')
    assert.deepEqual(first.copy, { reclaimed: false, reason: 'waiting' })
    assert.equal(await stat(copyPath(repo, first.id)).then(() => true, () => false), true, 'the copy waits for the answer')
    const waiting = await findSession(repo, first.id)
    assert.equal(waiting?.status, 'waiting')
    assert.equal(waiting?.caller?.['agentProviderSessionId'], 's-ask')
    assert.equal(waiting?.turnStartedAt, NOW.toISOString(), 'its turn began as it did')
    const before = await readUntimedDiary(repo, first.id)
    assert.deepEqual(before.map(l => l.kind), ['start', 'agent-provider-session', 'said', 'result', 'question', 'ended'])
    assert.deepEqual(before.at(-1), { kind: 'ended', status: 'waiting' })

    // A message written to the inbox before the turn ended would have been drained; here nothing waited.
    assert.equal(await stat(inboxPath(copyPath(repo, first.id))).then(() => true, () => false), false)

    // The agent's own session got the basic skills; a copy that stayed from an older version lacks them.
    const question = join(copyPath(repo, first.id), '.claude', 'skills', 'ask')
    assert.match(await readFile(join(question, 'SKILL.md'), 'utf8'), /^name: ask$/m, 'a session\'s copy carries the basic skills')
    await unlink(question)

    let resumedWith: string | undefined
    let questionAtResume = ''
    const finishing: Driver = {
      id: 'fake',
      start: async opts => {
        resumedWith = opts.resumeAgentProviderSessionId
        questionAtResume = await readFile(join(opts.cwd, '.claude', 'skills', 'ask', 'SKILL.md'), 'utf8').catch(() => '')
        return new FakeDriver({ turns: [{ text: 'Shipped.' }], agentProviderSessionId: 's-ask' }).start(opts)
      },
    }
    const second = await resumeSession(repo, { id: first.id, answer: 'Approve', driver: finishing, host: 'this-box', pid: 4243, now: () => new Date(NOW.getTime() + 3_600_000), ...testSession() })
    assert.equal(resumedWith, 's-ask', 'the session resumes by the id the record carries')
    assert.equal(second.id, first.id, 'the same session')
    assert.match(questionAtResume, /^name: ask$/m, 'a kept copy is given the links a new one gets before the agent goes on')
    assert.equal(second.status, 'done')
    assert.deepEqual(second.copy, { reclaimed: false, reason: 'next-message' })
    const done = await findSession(repo, first.id)
    assert.equal(done?.status, 'done')
    assert.equal(done?.startedAt, NOW.toISOString(), 'the start is the original one')
    assert.equal(done?.turnStartedAt, new Date(NOW.getTime() + 3_600_000).toISOString(), 'its last turn began as the answer resumed it: what came on its threads since, its agent may not have seen')
    const after = await readUntimedDiary(repo, first.id)
    assert.deepEqual(after.map(l => l.kind), ['start', 'agent-provider-session', 'said', 'result', 'question', 'ended', 'start', 'agent-provider-session', 'said', 'result', 'ended'], 'the diary goes on from where it stopped')
    assert.deepEqual(after.at(-1), { kind: 'ended', status: 'done' })
    const resumePrompt = after.find((l, i) => l.kind === 'start' && i > 4)
    assert.equal(resumePrompt?.['prompt'], 'You paused to ask: "Ship it?". The user chose: Approve. Continue with that decision.')
  } finally {
    await removeRepo(repo)
  }
})

test('a resumed session whose agent provider cannot start is recorded failed, not as the end its kept copy had before', async () => {
  const repo = await testRepo()
  try {
    const first = await runSession(repo, { prompt: '/work-queue', driver: new FakeDriver({ turns: [{ text: QUESTION }], agentProviderSessionId: 's-ask' }), now: () => NOW, ...testSession() })
    assert.equal(first.status, 'waiting')
    const dying: Driver = { id: 'fake', start: async () => { throw new Error('codex: not installed') } }
    const later = new Date(NOW.getTime() + 60_000)
    const second = await resumeSession(repo, { id: first.id, answer: 'Approve', driver: dying, now: () => later, ...testSession() })
    assert.equal(second.status, 'failed')
    const card = await findSession(repo, first.id)
    assert.equal(card?.status, 'failed', 'the record says how this leg ended')
    assert.equal(card?.endedAt, later.toISOString())
    assert.deepEqual((await readDiary(repo, first.id))?.at(-1), { kind: 'ended', status: 'failed', detail: 'codex: not installed', at: later.toISOString() })
  } finally {
    await removeRepo(repo)
  }
})

test('a question asked with the agent’s own tool ends the session waiting as a written one does, and its answer resumes it', async () => {
  const repo = await testRepo()
  try {
    // As Claude Code's AskUserQuestion: the agent said a sentence, and the driver stopped the turn on its question.
    const question = { title: 'Which colour?', header: 'Colour', options: [{ id: 'opt:0', label: 'Blue' }, { id: 'opt:1', label: 'Green', detail: 'Light green' }], recommended: 'opt:0' }
    const asking = new FakeDriver({ turns: [{ text: 'One thing first.', question }], agentProviderSessionId: 's-tool' })
    const first = await runSession(repo, { prompt: 'Make the background light', driver: asking, now: () => NOW, ...testSession() })
    assert.equal(first.status, 'waiting')
    const diary = await readUntimedDiary(repo, first.id)
    assert.deepEqual(diary.find(l => l.kind === 'question'), { kind: 'question', ...question })
    assert.deepEqual(diary.at(-1), { kind: 'ended', status: 'waiting' })

    const finishing = new FakeDriver({ turns: [{ text: 'Made it green.' }], agentProviderSessionId: 's-tool' })
    const second = await resumeSession(repo, { id: first.id, answer: 'Green', driver: finishing, now: () => NOW, ...testSession() })
    assert.equal(second.status, 'done')
    const resumed = (await readUntimedDiary(repo, first.id)).filter(l => l.kind === 'start').at(-1)
    assert.equal(resumed?.['prompt'], 'You paused to ask: "Which colour?". The user chose: Green. Continue with that decision.')
  } finally {
    await removeRepo(repo)
  }
})

test('a session that goes without ask waits on nothing its agent asks: its turn ends it done, and the person replies with a message', async () => {
  const repo = await testRepo()
  try {
    // A question asked with the agent's own tool is still how its turn ended: the diary has it.
    const question = { title: 'Which colour?', options: [{ id: 'opt:0', label: 'Blue' }] }
    const tool = await runSession(repo, { prompt: '/paint', driver: new FakeDriver({ turns: [{ text: 'One thing first.', question }] }), now: () => NOW, ...testSession(), pluginsWithout: ['ask'] })
    assert.equal(tool.status, 'done')
    assert.deepEqual(tool.copy, { reclaimed: false, reason: 'next-message' })
    const diary = await readUntimedDiary(repo, tool.id)
    assert.deepEqual(diary.find(l => l.kind === 'question'), { kind: 'question', ...question })
    assert.deepEqual(diary.at(-1), { kind: 'ended', status: 'done' })
    // A block the agent wrote is words, where no module reads one.
    const written = await runSession(repo, { prompt: '/plan', driver: new FakeDriver({ turns: [{ text: QUESTION }] }), now: () => new Date(NOW.getTime() + 60_000), ...testSession(), pluginsWithout: ['ask'] })
    assert.equal(written.status, 'done')
    assert.equal((await readUntimedDiary(repo, written.id)).some(l => l.kind === 'question'), false)
  } finally {
    await removeRepo(repo)
  }
})

test('a resumed session whose conversation its agent provider no longer has goes on in a fresh one: the same session, its record saying where, its agent pointed at its record and pull request first', async () => {
  const repo = await testRepo()
  try {
    const gitHost = fakeGitHost('agent-fix-it')
    gitHost.open()
    const first = await runSession(repo, { prompt: '/fix-it', driver: committingDriver(), now: () => NOW, ...testSession({ gitHost }) })
    assert.equal(first.status, 'done')
    assert.equal((await findSession(repo, first.id))?.caller?.['agentProviderSessionId'], 's-1')

    let sent: string[] = []
    const forgetful: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Answered the comment.' }], agentProviderSessionId: 's-2', gone: ['s-1'] }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    const second = await resumeSession(repo, { id: first.id, text: '/reply a comment came', driver: forgetful, now: () => NOW, ...testSession({ gitHost }) })
    assert.equal(second.id, first.id, 'the same session')
    assert.equal(second.status, 'done')
    const pointer = earlierWorkLine(first.id, { url: 'https://example.com/x/y/pull/12' })
    assert.equal(pointer, "Your earlier conversation in this session is gone, so this one starts without it. Before anything else, read what you did before: this session's record, `logs show 2026-09-16T14-01-00-000Z`, and the whole thread of its pull request, https://example.com/x/y/pull/12.")
    assert.deepEqual(sent, [promptSent('/reply a comment came', { attached: [{ text: pointer }] })], 'one prompt reached the agent: the words, then where its earlier work is')

    const after = await readUntimedDiary(repo, first.id)
    const resumed = after.slice(after.findIndex(l => l.kind === 'ended') + 1)
    assert.deepEqual(resumed.map(l => l.kind), ['notice', 'start', 'agent-provider-session', 'said', 'result', 'ended'], 'nothing of the refused try is in the diary')
    assert.equal(resumed[0]?.['message'], AFRESH_NOTICE)
    assert.equal(resumed[1]?.['prompt'], '/reply a comment came', 'the words as they were said, the pointer apart')
    assert.equal(resumed[1]?.['attached'], pointer)
    const card = await findSession(repo, first.id)
    assert.equal(card?.caller?.['agentProviderSessionId'], 's-2', 'the next resume continues the fresh conversation')
    assert.equal(card?.pr?.number, 12)
  } finally {
    await removeRepo(repo)
  }
})

test('a conversation that starts afresh is told where its earlier work is, then each part it was told before: the record says each apart', async () => {
  const repo = await testRepo()
  try {
    const tells = defineModule<SessionPlugin>({ name: 'tells', sessions: { beforeAgent: ctx => void ctx.context.push({ text: 'OpenAgent brings you new comments.' }) } })
    const modules = () => testSession({ also: [tells] })
    const first = await runSession(repo, { prompt: 'Fix the typo', driver: new FakeDriver({ turns: [{ text: 'Done.' }], agentProviderSessionId: 's-1' }), now: () => NOW, ...modules() })
    await resumeSession(repo, { id: first.id, text: 'Go on', driver: new FakeDriver({ turns: [{ text: 'Done again.' }], agentProviderSessionId: 's-2', gone: ['s-1'] }), now: () => NOW, ...modules() })
    const start = (await readUntimedDiary(repo, first.id)).filter(l => l.kind === 'start').at(-1)!
    assert.deepEqual(splitParts(start['attached'] as string, start['attachedParts'] as PartLength[]), [{ text: earlierWorkLine(first.id, undefined) }, { text: 'OpenAgent brings you new comments.' }])
  } finally {
    await removeRepo(repo)
  }
})

test('a resumed session whose record names no conversation goes on in a fresh one the same way', async () => {
  const repo = await testRepo()
  try {
    const first = await runSession(repo, { prompt: '/work-queue', driver: new FakeDriver({ turns: [{ text: 'Done.' }] }), now: () => NOW, ...testSession() })
    const card = await findSession(repo, first.id)
    delete card!.caller!['agentProviderSessionId']
    await recordSession(repo, card!, (await readDiary(repo, first.id))!)

    let resumedWith: string | undefined = 'unset'
    let sent: string[] = []
    const fresh: Driver = {
      id: 'fake',
      start: async opts => {
        resumedWith = opts.resumeAgentProviderSessionId
        const fake = await new FakeDriver({ turns: [{ text: 'Done again.' }] }).start(opts)
        sent = fake.prompts
        return fake
      },
    }
    const second = await resumeSession(repo, { id: first.id, text: 'one more thing', driver: fresh, now: () => NOW, ...testSession() })
    assert.equal(second.status, 'done')
    assert.equal(resumedWith, undefined)
    assert.deepEqual(sent, [promptSent('one more thing', { attached: [{ text: earlierWorkLine(first.id, undefined) }] })])
    const diary = await readUntimedDiary(repo, first.id)
    assert.deepEqual(diary.filter(l => l.kind === 'notice').map(l => l['message']), [AFRESH_NOTICE])
  } finally {
    await removeRepo(repo)
  }
})

test("a plugin's steps get each leg of a session as it starts and as it ends, its pull request and its first prompt; switched off, none", async () => {
  const repo = await testRepo()
  try {
    // A plugin of this computer's, a stand-in of the test's own for one such as notifications-command:
    // it notes what its steps are handed, where that one reads the pull request a leg starts with
    // and how the session ended.
    const seen: string[] = []
    const plugin = defineModule<SessionPlugin>({
      name: 'notes-the-session',
      plugin: { scope: 'computer' },
      sessions: {
        start: ctx => void seen.push(`start|${ctx.facts.github?.pr?.url ?? ''}`),
        end(ctx) {
          const end = ctx.outcome
          seen.push(`end|${end?.status}|${end?.status === 'waiting' ? end.question : ''}|${ctx.facts.github?.pr?.url ?? ''}|${ctx.project?.name}|${ctx.prompt}`)
        },
      },
    })
    const settings = settingsIn(localStore())
    await settings.set(enabledSetting('notes-the-session', 'computer', false), true)
    const modules = (gitHost?: GitHost) => testSession({ ...(gitHost ? { gitHost } : {}), also: [plugin] })

    const asking = new FakeDriver({ turns: [{ text: QUESTION }], agentProviderSessionId: 's-ask' })
    const first = await runSession(repo, { prompt: '/work-queue', driver: asking, now: () => NOW, ...modules() })
    assert.equal(first.status, 'waiting')
    assert.deepEqual(seen.splice(0), ['start|', 'end|waiting|Ship it?||repo|/work-queue'])

    const gitHost = fakeGitHost('agent-fix-it')
    gitHost.open()
    const second = await resumeSession(repo, { id: first.id, answer: 'Approve', driver: committingDriver(), now: () => NOW, ...modules(gitHost) })
    assert.equal(second.status, 'done')
    assert.deepEqual(seen.splice(0), ['start|', 'end|done||https://example.com/x/y/pull/12|repo|/work-queue'], "the session's first prompt, not the answer that continued it")

    // Continued again: this leg starts with the pull request the last one opened.
    const third = await resumeSession(repo, { id: first.id, text: 'one more thing', driver: new FakeDriver({ turns: [{ text: 'Done.' }] }), now: () => NOW, ...modules(gitHost) })
    assert.equal(third.status, 'done')
    assert.deepEqual(seen.splice(0), ['start|https://example.com/x/y/pull/12', 'end|done||https://example.com/x/y/pull/12|repo|/work-queue'])

    // Switched off on this computer, its steps are no session's, whatever the session's end.
    await settings.set(enabledSetting('notes-the-session', 'computer', false), false)
    const fourth = await runSession(repo, { prompt: '/work-queue', driver: new FakeDriver({ turns: [{ text: QUESTION }], agentProviderSessionId: 's-ask-2' }), now: () => new Date(NOW.getTime() + 60_000), ...modules() })
    assert.equal(fourth.status, 'waiting')
    assert.deepEqual(seen, [])
  } finally {
    await removeRepo(repo)
  }
})

test('a session that opens another pull request keeps the one before among its earlier ones, once', async () => {
  const repo = await testRepo()
  try {
    // Whatever the session's branch, the request the git host has for it now.
    let request = { number: 12, url: 'https://example.com/x/y/pull/12' }
    const gitHost: GitHost = { requestOfBranch: async () => request }
    const first = await runSession(repo, { prompt: 'fix it', driver: committingDriver(), now: () => NOW, ...testSession({ gitHost }) })
    assert.equal(first.status, 'done')
    assert.equal((await findSession(repo, first.id))?.caller?.['earlierPrs'], undefined, 'one request has no earlier one')

    request = { number: 13, url: 'https://example.com/x/y/pull/13' }
    await resumeSession(repo, { id: first.id, text: 'move it to a new branch', driver: new FakeDriver({ turns: [{ text: 'Moved.' }] }), now: () => NOW, ...testSession({ gitHost }) })
    const moved = await findSession(repo, first.id)
    assert.deepEqual(moved?.pr, request)
    assert.deepEqual(moved?.caller?.['earlierPrs'], [{ number: 12, url: 'https://example.com/x/y/pull/12' }])

    // The same request again: nothing new among the earlier ones.
    await resumeSession(repo, { id: first.id, text: 'one more thing', driver: new FakeDriver({ turns: [{ text: 'Done.' }] }), now: () => NOW, ...testSession({ gitHost }) })
    assert.deepEqual((await findSession(repo, first.id))?.caller?.['earlierPrs'], [{ number: 12, url: 'https://example.com/x/y/pull/12' }])

    // The work moved back to the first branch: its request is the session's again, and no earlier one.
    request = { number: 12, url: 'https://example.com/x/y/pull/12' }
    await resumeSession(repo, { id: first.id, text: 'back to the first branch', driver: new FakeDriver({ turns: [{ text: 'Back.' }] }), now: () => NOW, ...testSession({ gitHost }) })
    const back = await findSession(repo, first.id)
    assert.deepEqual(back?.pr, request)
    assert.deepEqual(back?.caller?.['earlierPrs'], [{ number: 13, url: 'https://example.com/x/y/pull/13' }])
  } finally {
    await removeRepo(repo)
  }
})

test('a line already in the inbox when the turn ends becomes the next turn of the same session, which has the session\'s sentence from the first', async () => {
  const repo = await testRepo()
  try {
    const chatty: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'First turn done.' }, { text: 'Second turn done.' }] }).start(opts)
        return wrap(fake, async () => {
          if (fake.prompts.length === 0) await appendInbox(inboxPath(opts.cwd), { kind: 'message', text: 'also add a test' })
        })
      },
    }
    const outcome = await runSession(repo, { prompt: '/work-queue', model: 'opus', publish: 'commit', driver: chatty, now: () => NOW, ...testSession() })
    assert.equal(outcome.status, 'done')
    const diary = await readUntimedDiary(repo, outcome.id)
    assert.deepEqual(diary.filter(l => l.kind === 'start').map(l => l['prompt']), ['/work-queue', 'also add a test'])
    assert.deepEqual(diary.filter(l => l.kind === 'start').map(l => l['added']), [PUBLISH_LINES.commit, undefined], 'the sentence goes once: the conversation has it (#2527)')
    assert.deepEqual(diary.filter(l => l.kind === 'said').map(l => l['text']), ['First turn done.', 'Second turn done.'])
  } finally {
    await removeRepo(repo)
  }
})

test("on a computer shared by a team, each message's start says who sent it: the session's first prompt its person, a line from its inbox whoever wrote it, a resume whoever said it", async () => {
  const repo = await testRepo()
  try {
    const suleiman = { login: 'suleimansh', name: 'Suleiman Shahbari', id: 13323859, owner: true, first: true as const, owners: ['suleimansh'] }
    const rom = { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom' }
    const chatty: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'First turn done.' }, { text: 'Second turn done.' }] }).start(opts)
        return wrap(fake, async () => {
          if (fake.prompts.length === 0) await appendInbox(inboxPath(opts.cwd), { kind: 'message', text: 'also add a test', by: rom })
        })
      },
    }
    const outcome = await runSession(repo, { prompt: 'Fix the typo', startedFor: suleiman, driver: chatty, now: () => NOW, ...testSession() })
    await resumeSession(repo, { id: outcome.id, text: 'Thanks.', by: rom, driver: new FakeDriver({ turns: [{ text: 'Welcome.' }] }), now: () => NOW, ...testSession() })
    const starts = (await readUntimedDiary(repo, outcome.id)).filter(l => l.kind === 'start')
    assert.deepEqual(starts.map(l => l['by']), [{ login: 'suleimansh', name: 'Suleiman Shahbari' }, rom, rom])
  } finally {
    await removeRepo(repo)
  }
})

test("a session an automation starts is the scheduler's, for whose comment called for it; a resume its automation asks for is the scheduler's too", async () => {
  const repo = await testRepo()
  try {
    const found = 'The scheduler starts this command when its check prints something.\nYou are called on issue #7:\n- @brillout commented:\nFix it.\n\nPlease.'
    const told = defineModule<SessionPlugin>({ name: 'tells', sessions: { beforeAgent: ctx => void ctx.context.push({ text: 'OpenAgent brings you new comments.' }) } })
    const outcome = await runSession(repo, { prompt: '/reply', attached: found, automation: 'reply', calledBy: 'brillout', driver: new FakeDriver({ turns: [{ text: 'Replied.' }] }), now: () => NOW, ...testSession({ also: [told] }) })
    await resumeSession(repo, { id: outcome.id, text: 'New on your pull request', automation: 'reply', driver: new FakeDriver({ turns: [{ text: 'Done.' }] }), now: () => NOW, ...testSession() })
    const starts = (await readUntimedDiary(repo, outcome.id)).filter(l => l.kind === 'start')
    assert.deepEqual(starts.map(l => l['by']), [{ openagent: 'scheduler', automation: 'reply', for: 'brillout' }, { openagent: 'scheduler', automation: 'reply' }])
    // What its check found is named apart from what the modules hand the agent after it: the page shows it alone.
    assert.deepEqual(starts.map(l => [l['attached'], l['found']]), [[`${found}\n\nOpenAgent brings you new comments.`, found], [undefined, undefined]])
    // And who told each part: the scheduler's plugin its check's, OpenAgent that of a module with no switch.
    assert.deepEqual(splitParts(starts[0]!['attached'] as string, starts[0]!['attachedParts'] as PartLength[]), [{ text: found, plugin: '@openagt/automations' }, { text: 'OpenAgent brings you new comments.' }])
  } finally {
    await removeRepo(repo)
  }
})

test("a resume an automation asks for with its plugin goes with that plugin, switched off in the session's project: its steps run, and its mark keeps it with the automation; a person's resume after it goes without (#2770)", async () => {
  const repo = await testRepo()
  try {
    const legs: string[] = []
    const replies = defineModule<SessionPlugin>({ name: 'replies', plugin: { scope: 'project' }, sessions: { beforeAgent: ctx => void legs.push(ctx.resume?.text ?? ctx.prompt) } })
    const modules = () => testSession({ also: [replies] })
    const outcome = await runSession(repo, { prompt: 'Fix the typo', driver: new FakeDriver({ turns: [{ text: 'Fixed.' }] }), now: () => NOW, ...modules() })
    await resumeSession(repo, { id: outcome.id, text: 'Wrong place', automation: 'reply', plugin: 'replies', driver: new FakeDriver({ turns: [{ text: 'Moved.' }] }), now: () => NOW, ...modules() })
    assert.deepEqual(runnerMark((await findSession(repo, outcome.id))!)?.resumed?.plugin, 'replies')
    await resumeSession(repo, { id: outcome.id, text: 'Thanks.', driver: new FakeDriver({ turns: [{ text: 'Welcome.' }] }), now: () => NOW, ...modules() })
    assert.deepEqual(legs, ['Wrong place'], "off in the project: only the automation's leg went with it")
  } finally {
    await removeRepo(repo)
  }
})

test("the agent is told who a message is from when that is not the session's person, and nothing of who pressed Stop on its last turn", async () => {
  const repo = await testRepo()
  try {
    const suleiman = { login: 'suleimansh', name: 'Suleiman Shahbari', id: 13323859, owner: true, first: true as const, owners: ['suleimansh'] }
    const rom = { login: 'brillout', name: 'Rom', avatar: 'https://avatars.example.com/rom' }
    let sent: string[] = []
    const chatty: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'First turn done.' }, { text: 'Second turn done.' }] }).start(opts)
        sent = fake.prompts
        return wrap(fake, async () => {
          if (fake.prompts.length === 0) await appendInbox(inboxPath(opts.cwd), { kind: 'message', text: 'also add a test', by: rom })
        })
      },
    }
    const outcome = await runSession(repo, { prompt: 'Fix the typo', startedFor: suleiman, driver: chatty, now: () => NOW, ...testSession() })
    assert.equal(outcome.status, 'done')
    const from = 'This message is from Rom (@brillout), not from Suleiman Shahbari (@suleimansh), whom this session was started for.'
    const starts = (await readUntimedDiary(repo, outcome.id)).filter(l => l.kind === 'start')
    assert.deepEqual(starts.map(l => l['by']), [{ login: 'suleimansh', name: 'Suleiman Shahbari' }, rom], "the session's first prompt is its person's, the next Rom's")
    assert.deepEqual(starts.map(l => l['attached']), [undefined, from], "the agent is told Rom's is not its person's")
    assert.equal(sent[1], promptSent('also add a test', { attached: [{ text: from }] }))

    // Rom pressed Stop on the session's last turn (its host wrote so); Suleiman goes on with it.
    await appendDiary(repo, outcome.id, [{ kind: 'act', act: 'Stopped', by: rom, at: NOW.toISOString() }, { kind: 'ended', status: 'stopped', at: NOW.toISOString() }])
    let resumed: string[] = []
    const going: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'Going on.' }] }).start(opts)
        resumed = fake.prompts
        return fake
      },
    }
    await resumeSession(repo, { id: outcome.id, text: 'Go on, the stop was not meant.', by: { login: 'suleimansh', name: 'Suleiman Shahbari' }, driver: going, now: () => NOW, ...testSession() })
    assert.deepEqual(resumed, [promptSent('Go on, the stop was not meant.', {})], 'nothing of who stopped it, nor of whom it is from: its person')
    assert.deepEqual((await readUntimedDiary(repo, outcome.id)).filter(l => l.kind === 'start').at(-1)?.['by'], { login: 'suleimansh', name: 'Suleiman Shahbari' })
  } finally {
    await removeRepo(repo)
  }
})

test('a message that says how far to take the work changes the session\'s level from it on: the sentence after it and every later one, and the record', async () => {
  const repo = await testRepo()
  try {
    const chatty: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await new FakeDriver({ turns: [{ text: 'First turn done.' }, { text: 'Shipped.' }, { text: 'Kept local.' }] }).start(opts)
        return wrap(fake, async () => {
          if (fake.prompts.length > 0) return
          // Both waiting when the first turn ends: each takes effect from its own message on.
          await appendInbox(inboxPath(opts.cwd), { kind: 'message', text: 'ship it', publish: 'pr' })
          await appendInbox(inboxPath(opts.cwd), { kind: 'message', text: 'and keep this one local', publish: 'nothing' })
        })
      },
    }
    const outcome = await runSession(repo, { prompt: 'fix the typo', publish: 'commit', driver: chatty, now: () => NOW, ...testSession() })
    assert.equal(outcome.status, 'done')
    const starts = (await readUntimedDiary(repo, outcome.id)).filter(l => l.kind === 'start')
    assert.deepEqual(starts.map(l => [l['prompt'], l['added']]), [
      ['fix the typo', PUBLISH_LINES.commit],
      ['ship it', PUBLISH_LINES.pr],
      // `nothing` takes the level away: said once, as the earlier sentence was.
      ['and keep this one local', NO_LEVEL_LINE],
    ])
    const record = await findSession(repo, outcome.id)
    assert.equal(runnerMark(record!)?.publish, undefined, 'the record says the level it ended at')
    assert.equal(record?.caller?.['publish'], undefined, 'for its readers too')
  } finally {
    await removeRepo(repo)
  }
})

test('the account a session works as at the git host is on its record, and a resume goes on as it; a session recorded with none works as the one sessions use, named from then on', async () => {
  const repo = await testRepo()
  try {
    const accounts = fakeAccounts({ 'octo-computer': {}, 'octo-one': {} })
    const first = await runSession(repo, { prompt: 'Fix the typo', gitAccount: 'octo-one', driver: new FakeDriver({ turns: [{ text: 'Done.' }], agentProviderSessionId: 's-1' }), now: ticking(), ...testSession({ accounts }) })
    const card = await findSession(repo, first.id)
    assert.equal(runnerMark(card!)?.gitAccount, 'octo-one')
    assert.equal(card!.caller?.['gitAccount'], 'octo-one', 'what the dashboard reads')
    await resumeSession(repo, { id: first.id, text: 'Go on.', driver: new FakeDriver({ turns: [{ text: 'Done.' }] }), now: ticking(), ...testSession({ accounts }) })
    assert.equal((await findSession(repo, first.id))!.caller?.['gitAccount'], 'octo-one')
    assert.deepEqual(accounts.workedAs, ['octo-one', 'octo-one'])

    // A session that worked as no account at GitHub, in a repository that was on none then.
    const unnamed = await runSession(repo, { prompt: 'Fix the other typo', driver: new FakeDriver({ turns: [{ text: 'Done.' }], agentProviderSessionId: 's-2' }), now: ticking(), ...testSession() })
    assert.equal((await findSession(repo, unnamed.id))!.caller?.['gitAccount'], undefined)
    await resumeSession(repo, { id: unnamed.id, text: 'Go on.', driver: new FakeDriver({ turns: [{ text: 'Done.' }] }), now: ticking(), ...testSession({ accounts }) })
    assert.equal((await findSession(repo, unnamed.id))!.caller?.['gitAccount'], 'octo-computer')
  } finally {
    await removeRepo(repo)
  }
})

test('a resume can give the session a new level, or take its level away; its record says so, for its readers too', async () => {
  const repo = await testRepo()
  try {
    const prompts: string[] = []
    const listening = (text: string): Driver => ({ id: 'fake', start: async opts => wrap(await new FakeDriver({ turns: [{ text }], agentProviderSessionId: 's-1' }).start(opts), async prompt => void prompts.push(prompt)) })
    const first = await runSession(repo, { prompt: 'Fix the typo', publish: 'commit', driver: listening('Done.'), host: 'this-box', pid: 4242, now: ticking(), ...testSession() })
    assert.equal((await findSession(repo, first.id))?.caller?.['publish'], 'commit', 'a reader finds the level beside the host')
    await resumeSession(repo, { id: first.id, text: 'Ship it.', publish: 'pr', driver: listening('Done.'), host: 'this-box', pid: 4243, now: ticking(), ...testSession() })
    assert.equal(prompts[1], `Ship it.\n\n${PUBLISH_LINES.pr}`)
    assert.equal(runnerMark((await findSession(repo, first.id))!)?.publish, 'pr')
    assert.equal((await findSession(repo, first.id))?.caller?.['publish'], 'pr')
    await resumeSession(repo, { id: first.id, text: 'Go on.', driver: listening('Done.'), host: 'this-box', pid: 4244, now: ticking(), ...testSession() })
    assert.equal(prompts[2], 'Go on.', 'no level given: the one it was given last, which its conversation has')
    assert.equal(runnerMark((await findSession(repo, first.id))!)?.publish, 'pr')
    await resumeSession(repo, { id: first.id, text: 'Keep it local.', publish: null, driver: listening('Done.'), host: 'this-box', pid: 4245, now: ticking(), ...testSession() })
    assert.equal(prompts[3], `Keep it local.\n\n${NO_LEVEL_LINE}`, 'its level taken away: said once, as its earlier sentence was')
    assert.equal(runnerMark((await findSession(repo, first.id))!)?.publish, undefined)
    assert.equal((await findSession(repo, first.id))?.caller?.['publish'], undefined)
  } finally {
    await removeRepo(repo)
  }
})

test('a line written after the last turn took the inbox, while the card still said running, is sent by the same process before the session ends', async () => {
  const repo = await testRepo()
  try {
    const driver = new FakeDriver({ turns: [{ text: 'First turn done.' }, { text: 'Late line handled.' }] })
    let late = true
    const recording: Driver = {
      id: 'fake',
      start: async opts => {
        const fake = await driver.start(opts)
        return {
          id: fake.id,
          cwd: fake.cwd,
          ...(fake.log ? { log: fake.log } : {}),
          // The turn is over and has taken its inbox, and the card does not say ended yet: the
          // moment a dashboard still sees the session working and hands it a line.
          prompt: async (text, promptOpts) => {
            const turn = await fake.prompt(text, promptOpts)
            if (late) await appendInbox(inboxPath(opts.cwd), { kind: 'message', text: 'one more thing' })
            late = false
            return turn
          },
          dispose: () => fake.dispose(),
        }
      },
    }
    const outcome = await runSession(repo, { prompt: '/work-queue', attached: 'Found:\n["one entry"]', model: 'opus', driver: recording, now: () => NOW, ...testSession() })
    assert.equal(outcome.status, 'done')
    assert.deepEqual(outcome.copy, { reclaimed: false, reason: 'next-message' })
    const diary = await readUntimedDiary(repo, outcome.id)
    assert.deepEqual(diary.map(l => l.kind), ['start', 'agent-provider-session', 'said', 'result', 'ended', 'start', 'agent-provider-session', 'said', 'result', 'ended'])
    assert.deepEqual(diary.filter(l => l.kind === 'start').map(l => l['prompt']), ['/work-queue', 'one more thing'])
    assert.deepEqual(diary.filter(l => l.kind === 'start').map(l => l['attached']), ['Found:\n["one entry"]', undefined], 'what was handed over went with the session\'s own prompt, not with the late line')
    assert.equal((await findSession(repo, outcome.id))?.status, 'done')
  } finally {
    await removeRepo(repo)
  }
})

test('the images a session is started with go with its own prompt, a resume\'s with its text, and the record names each with the prompt it went with', async () => {
  const repo = await testRepo()
  try {
    const screenshot = `${'a'.repeat(64)}.png`
    const another = `${'b'.repeat(64)}.webp`
    const images: (string[] | undefined)[] = []
    const seeing = (): Driver => {
      const driver = new FakeDriver({ turns: [{ text: 'It says hello.' }] })
      return {
        id: 'fake',
        start: async opts => {
          const fake = await driver.start(opts)
          return { id: fake.id, cwd: fake.cwd, ...(fake.log ? { log: fake.log } : {}), prompt: (text, sent) => (images.push(sent?.images), fake.prompt(text, sent)), dispose: () => fake.dispose() }
        },
      }
    }
    const first = await runSession(repo, { prompt: 'What word is in this screenshot?', images: [screenshot], driver: seeing(), now: () => NOW, ...testSession() })
    assert.equal(first.status, 'done')
    const second = await resumeSession(repo, { id: first.id, text: 'And in this one?', images: [another], driver: seeing(), now: () => NOW, ...testSession() })
    assert.equal(second.status, 'done')
    assert.deepEqual(images, [[screenshot], [another]])
    const diary = await readUntimedDiary(repo, first.id)
    assert.deepEqual(diary.filter(l => l.kind === 'start').map(l => [l['prompt'], l['images']]), [['What word is in this screenshot?', [screenshot]], ['And in this one?', [another]]])
  } finally {
    await removeRepo(repo)
  }
})

test('images alone start a session, which is named from its report, and continue it; nothing at all does not', async () => {
  const repo = await testRepo()
  try {
    const screenshot = `${'a'.repeat(64)}.png`
    const another = `${'b'.repeat(64)}.png`
    const asked: string[] = []
    const driver = (): Driver => ({
      id: 'claude-code',
      namingModel: 'haiku',
      start: opts =>
        new FakeDriver({
          respond: prompt => {
            if (!prompt.includes('Name this coding session')) return 'I aligned the settings rows.'
            asked.push(prompt)
            return 'Settings rows alignment'
          },
        }).start(opts),
    })
    const first = await runSession(repo, { prompt: '', images: [screenshot], driver: driver(), now: () => NOW, ...testSession() })
    assert.equal(first.status, 'done')
    assert.equal(asked.length, 1, 'named once, from its report')
    assert.match(asked[0]!, /--------\nI aligned the settings rows\.\n--------/)
    assert.equal((await findSession(repo, first.id))?.title, 'Settings rows alignment')
    assert.equal((await resumeSession(repo, { id: first.id, text: '', images: [another], driver: driver(), now: () => NOW, ...testSession() })).status, 'done')
    const diary = await readUntimedDiary(repo, first.id)
    assert.deepEqual(diary.filter(l => l.kind === 'start').map(l => [l['prompt'], l['images']]), [['', [screenshot]], ['', [another]]])
    await assert.rejects(resumeSession(repo, { id: first.id, text: '', driver: driver(), now: () => NOW, ...testSession() }), /a text, images or files, or an answer is needed/)
  } finally {
    await removeRepo(repo)
  }
})

test('a signal that comes while the session records and reclaims is ignored: the session ends as it ended', async () => {
  const repo = await testRepo()
  try {
    // Without its handler, this signal would end this test's own process.
    const gitHost = fakeGitHost('none', async () => {
      process.kill(process.pid, 'SIGINT')
      await new Promise(resolve => setTimeout(resolve, 50))
    })
    const outcome = await runSession(repo, { prompt: '/work-queue', model: 'opus', driver: new FakeDriver({ turns: [{ text: 'Done.' }] }), now: () => NOW, ...testSession({ gitHost }) })
    assert.equal(outcome.status, 'done')
    assert.deepEqual(outcome.copy, { reclaimed: false, reason: 'next-message' })
    assert.equal((await findSession(repo, outcome.id))?.status, 'done')
  } finally {
    await removeRepo(repo)
  }
})

test('a resume waits while another process of the session holds its lock, then reads the session as that one left it', async () => {
  const repo = await testRepo()
  try {
    const first = await runSession(repo, { prompt: '/work-queue', model: 'opus', driver: new FakeDriver({ turns: [{ text: QUESTION }], agentProviderSessionId: 's-ask' }), now: () => NOW, ...testSession() })
    assert.equal(first.status, 'waiting')
    // The session's own process, or an earlier resume, still at work.
    const alive = new Set([777])
    await acquireSessionLock(repo, first.id, { pid: 777, isAlive: pid => alive.has(pid) })
    let started = false
    const finishing: Driver = { id: 'fake', start: async opts => ((started = true), new FakeDriver({ turns: [{ text: 'Shipped.' }] }).start(opts)) }
    const resuming = resumeSession(repo, { id: first.id, answer: 'Approve', driver: finishing, pid: 778, isAlive: pid => alive.has(pid), now: () => NOW, ...testSession() })
    await new Promise(resolve => setTimeout(resolve, 1200))
    assert.equal(started, false, 'the resume waits for the holder')
    assert.equal((await findSession(repo, first.id))?.status, 'waiting')
    await releaseSessionLock(repo, first.id, 777)
    const second = await resuming
    assert.equal(started, true)
    assert.equal(second.status, 'done')
  } finally {
    await removeRepo(repo)
  }
})

/** A driver whose sessions say the context cap each prompt goes with, `during` run as a prompt is sent (the first one is #0). */
function capsDriver(caps: (number | undefined)[], during?: (cwd: string, i: number) => Promise<void>): Driver {
  return {
    id: 'fake',
    start: async opts => {
      const fake = await new FakeDriver({ turns: [{ text: 'Done.' }] }).start(opts)
      const prompt = fake.prompt.bind(fake)
      let i = 0
      // On the session itself: a line the turn's end takes from the inbox is sent by the session's own prompt.
      fake.prompt = async (text, sent = {}) => {
        caps.push(sent.contextCap)
        await during?.(opts.cwd, i++)
        return prompt(text, sent)
      }
      return fake
    },
  }
}

test("a session's context cap goes with each prompt to its agent, its mark keeps the pick, and a resume goes on with it; none picked is the default cap, full is none, and a session recorded with none ran before the cap, on the full window", async () => {
  const repo = await testRepo()
  try {
    const caps: (number | undefined)[] = []
    const driver = capsDriver(caps)
    const full = await runSession(repo, { prompt: 'read it all', context: 'full', driver, now: () => NOW, ...testSession() })
    assert.equal(full.status, 'done')
    assert.equal(runnerMark((await findSession(repo, full.id))!)?.context, 'full')
    const capped = await runSession(repo, { prompt: 'read some', driver, now: () => new Date(NOW.getTime() + 60_000), ...testSession() })
    assert.deepEqual(caps, [undefined, 500_000])
    assert.equal(runnerMark((await findSession(repo, capped.id))!)?.context, 500_000, 'the default is kept as the pick it ran with')
    // A session from before the cap: its mark has no pick.
    const older = await runSession(repo, { prompt: 'read it all, before the cap', context: 'full', driver, now: () => new Date(NOW.getTime() + 120_000), ...testSession() })
    const card = (await findSession(repo, older.id))!
    const { context: _context, ...before } = card.caller!['runner'] as Record<string, unknown>
    await recordSession(repo, { ...card, caller: { ...card.caller, runner: before } }, (await readDiary(repo, older.id)) ?? [])
    assert.equal(runnerMark((await findSession(repo, older.id))!)?.context, undefined)
    caps.length = 0
    await resumeSession(repo, { id: full.id, text: 'go on', driver, now: () => NOW, ...testSession() })
    await resumeSession(repo, { id: capped.id, text: 'go on', driver, now: () => NOW, ...testSession() })
    await resumeSession(repo, { id: older.id, text: 'go on', driver, now: () => NOW, ...testSession() })
    assert.deepEqual(caps, [undefined, 500_000, undefined])
  } finally {
    await removeRepo(repo)
  }
})

test("a message changes a session's Context from it on (#2598): sent while it works, sent to it ended, or queued for it; its record keeps the new pick", async () => {
  const repo = await testRepo()
  try {
    const caps: (number | undefined)[] = []
    // While the first prompt runs, the person sends a message with another Context: the prompt it becomes goes with its cap.
    // The box sends the session's options whole: its level, a word, with them.
    const driver = capsDriver(caps, async (cwd, i) => {
      if (i === 0) await appendInbox(inboxPath(cwd), { kind: 'message', text: 'keep less', options: { publish: 'pr', 'agent-driver': { driver: 'fake', context: 200_000 } } })
    })
    const session = await runSession(repo, { prompt: 'read some', driver, now: () => NOW, ...testSession() })
    assert.equal(session.status, 'done')
    assert.deepEqual(caps, [500_000, 200_000])
    assert.equal(runnerMark((await findSession(repo, session.id))!)?.context, 200_000, 'the record says it at once')
    // Sent to it ended, the message's Context is the resumed leg's, from its first prompt on; one that names none keeps it.
    caps.length = 0
    const plain = capsDriver(caps)
    await resumeSession(repo, { id: session.id, text: 'read it all', context: 'full', driver: plain, now: () => NOW, ...testSession() })
    assert.equal(runnerMark((await findSession(repo, session.id))!)?.context, 'full')
    await resumeSession(repo, { id: session.id, text: 'go on', driver: plain, now: () => NOW, ...testSession() })
    assert.deepEqual(caps, [undefined, undefined])
    // What waited for it: the first line's Context goes with the resume, a later line's from that line on.
    caps.length = 0
    await appendInbox(waitingPath(repo, session.id), { kind: 'message', text: 'less again', options: { publish: 'pr', 'agent-driver': { driver: 'fake', context: 300_000 } } })
    await appendInbox(waitingPath(repo, session.id), { kind: 'message', text: 'and less still', options: { 'agent-driver': { context: 200_000 } } })
    await resumeSession(repo, { id: session.id, inbox: true, driver: plain, now: () => NOW, ...testSession() })
    assert.deepEqual(caps, [300_000, 200_000])
    assert.equal(runnerMark((await findSession(repo, session.id))!)?.context, 200_000)
  } finally {
    await removeRepo(repo)
  }
})

/** A driver whose sessions say the model and the effort each prompt goes with, and hand `during` its options as a prompt is sent (the first one is #0). */
function picksDriver(picks: string[], during?: (cwd: string, i: number, sent: DriverPromptOptions) => Promise<void>): Driver {
  return {
    id: 'fake',
    start: async opts => {
      const fake = await new FakeDriver({ turns: [{ text: 'Done.' }] }).start(opts)
      const prompt = fake.prompt.bind(fake)
      let i = 0
      // On the session itself: a line the turn's end takes from the inbox is sent by the session's own prompt.
      fake.prompt = async (text, sent = {}) => {
        picks.push(`${sent.model ?? '-'} ${sent.effort ?? '-'}`)
        await during?.(opts.cwd, i++, sent)
        return prompt(text, sent)
      }
      return fake
    },
  }
}

/** A message with the session's options, as its box sends them. */
const picking = (text: string, slice: Record<string, unknown>): Extract<PromptLine, { kind: 'message' }> => ({ kind: 'message', text, options: { 'agent-driver': { driver: 'fake', ...slice } } })

test("a message changes a session's model and effort from it on (#3004): one that changes them needs a turn of its own; sent while it works, sent to it ended, or queued for it; its record keeps the pick", async () => {
  const repo = await testRepo()
  try {
    const picks: string[] = []
    const ownTurn: boolean[] = []
    // While the first prompt runs, the person sends a message picking another model, with no effort: the prompt it becomes runs on that model, at its own level.
    const driver = picksDriver(picks, async (cwd, i, sent) => {
      if (i !== 0) return
      // Which messages a turn under way cannot take: the ones that change the model or the effort in force.
      for (const line of [picking('same', { model: 'opus', effort: 'high' }), picking('context', { context: 200_000 }), picking('effort', { effort: 'high' }), picking('lower', { effort: 'low' }), picking('fable', { model: 'fable' })]) ownTurn.push(sent.ownTurn?.(line) ?? false)
      await appendInbox(inboxPath(cwd), picking('on Fable', { model: 'fable' }))
    })
    const session = await runSession(repo, { prompt: 'build it', model: 'opus', effort: 'high', driver, now: () => NOW, ...testSession() })
    assert.equal(session.status, 'done')
    assert.deepEqual(ownTurn, [false, false, false, true, true])
    assert.deepEqual(picks, ['opus high', 'fable -'])
    let card = (await findSession(repo, session.id))!
    assert.deepEqual(runnerMark(card)?.picked, { model: 'fable' }, 'the record says it at once')
    assert.equal(card.model, 'fable')
    assert.equal(card.effort, undefined, 'the level is the new model\'s own: the one picked before no longer holds')
    // Sent to it ended, it goes on with it; a resume that picks an effort alone keeps the model.
    picks.length = 0
    const plain = picksDriver(picks)
    await resumeSession(repo, { id: session.id, text: 'go on', driver: plain, now: () => NOW, ...testSession() })
    await resumeSession(repo, { id: session.id, text: 'think harder', effort: 'max', driver: plain, now: () => NOW, ...testSession() })
    assert.deepEqual(picks, ['fable -', 'fable max'])
    assert.deepEqual(runnerMark((await findSession(repo, session.id))!)?.picked, { model: 'fable', effort: 'max' })
    // What waited for it: the first line's pick goes with the resume, a later line's from that line on.
    picks.length = 0
    await appendInbox(waitingPath(repo, session.id), picking('lower', { model: 'fable', effort: 'low' }))
    await appendInbox(waitingPath(repo, session.id), picking('back to Opus', { model: 'opus' }))
    await resumeSession(repo, { id: session.id, inbox: true, driver: plain, now: () => NOW, ...testSession() })
    assert.deepEqual(picks, ['fable low', 'opus -'])
    card = (await findSession(repo, session.id))!
    assert.deepEqual(runnerMark(card)?.picked, { model: 'opus' })
    assert.equal(card.model, 'opus')
    // A resume that picks a model alone leaves no effort before it on the record: the leg after it runs at the model's own level too.
    picks.length = 0
    await resumeSession(repo, { id: session.id, text: 'think hard', effort: 'max', driver: plain, now: () => NOW, ...testSession() })
    assert.equal((await findSession(repo, session.id))?.effort, 'max')
    await resumeSession(repo, { id: session.id, text: 'on Sonnet', model: 'sonnet', driver: plain, now: () => NOW, ...testSession() })
    assert.equal((await findSession(repo, session.id))?.effort, undefined)
    await resumeSession(repo, { id: session.id, text: 'go on', driver: plain, now: () => NOW, ...testSession() })
    assert.deepEqual(picks, ['opus max', 'sonnet -', 'sonnet -'])
  } finally {
    await removeRepo(repo)
  }
})

test("a pick the agent provider's models do not allow is not taken, and the log says why: a model it does not list, one that holds less than the conversation, an effort the model does not take; nor does it end a turn once the models are known", async () => {
  const repo = await testRepo()
  try {
    const picks: string[] = []
    const models: DriverModel[] = [
      { id: 'opus', name: 'Opus 5.5', resolvedId: 'claude-opus-5-5', efforts: [{ id: 'low' }, { id: 'high' }], contextWindow: 1_000_000 },
      { id: 'haiku', name: 'Haiku 5.5', efforts: [{ id: 'low' }], contextWindow: 200_000 },
    ]
    const ownTurn: boolean[] = []
    const listing = picksDriver(picks, async (_cwd, i, sent) => {
      if (i !== 0) return
      const line = (slice: Record<string, unknown>) => picking('x', slice)
      // The first look starts reading the models: until they are in, a pick ends the turn as it looks.
      ownTurn.push(sent.ownTurn?.(line({ model: 'gpt-6-sol' })) ?? false)
      await new Promise(resolve => setTimeout(resolve, 20))
      ownTurn.push(sent.ownTurn?.(line({ model: 'gpt-6-sol' })) ?? false, sent.ownTurn?.(line({ model: 'haiku' })) ?? false)
    })
    const driver: Driver = { ...listing, listModels: async () => models }
    const session = await runSession(repo, { prompt: 'build it', model: 'opus', effort: 'high', driver, now: () => NOW, ...testSession() })
    assert.deepEqual(ownTurn, [true, false, true])
    const notices = async () => ((await readDiary(repo, session.id)) ?? []).flatMap(line => (line.kind === 'notice' ? [String(line['message'])] : []))
    picks.length = 0
    await resumeSession(repo, { id: session.id, text: 'on GPT', model: 'gpt-6-sol', driver, now: () => NOW, ...testSession() })
    assert.equal((await notices()).at(-1), 'gpt-6-sol is not a model of this agent provider. The session continues with Opus 5.5.')
    await resumeSession(repo, { id: session.id, text: 'think at max', effort: 'max', driver, now: () => NOW, ...testSession() })
    assert.equal((await notices()).at(-1), 'Opus 5.5 does not offer the effort max, so it uses its default effort.')
    assert.deepEqual(picks, ['opus high', 'opus -'], 'the model stays, at its own level')
    // A conversation bigger than the model holds.
    const card = (await findSession(repo, session.id))!
    await recordSession(repo, { ...card, contextTokens: 350_000 }, (await readDiary(repo, session.id)) ?? [])
    picks.length = 0
    await resumeSession(repo, { id: session.id, text: 'on Haiku', model: 'haiku', driver, now: () => NOW, ...testSession() })
    assert.equal((await notices()).at(-1), 'Haiku 5.5 holds 200k tokens and this conversation has 350k, so the session continues with Opus 5.5. To switch, first pick a Context of 200k or less. Once the agent has compacted the conversation, pick Haiku 5.5 again.')
    assert.deepEqual(picks, ['opus -'])
    assert.deepEqual(runnerMark((await findSession(repo, session.id))!)?.picked, { model: 'opus' }, 'the pick before it, at its own level, stands')
  } finally {
    await removeRepo(repo)
  }
})

/** A driver on accounts, as a rotation runs them: each prompt on the one it picks, else the one the session is on (Rom's at first); what each prompt was handed is kept. */
function accountsDriver(seen: string[], during?: (cwd: string, i: number, sent: DriverPromptOptions) => Promise<void>): Driver {
  return {
    id: 'fake',
    start: async opts => {
      const fake = await new FakeDriver({ turns: [{ text: 'Done.' }] }).start(opts)
      const prompt = fake.prompt.bind(fake)
      let on = 'Rom'
      let i = 0
      fake.prompt = async (text, sent = {}) => {
        on = sent.account ?? on
        seen.push(`${on} ${sent.account ?? '-'}`)
        await fake.log?.record({ type: 'account', account: on })
        await during?.(opts.cwd, i++, sent)
        return prompt(text, sent)
      }
      return fake
    },
  }
}

test("a message moves a session to another of its agent's accounts (#3017): the prompt it becomes alone names it, one sent while it works ends the turn, and one that waited for it goes with the resume", async () => {
  const repo = await testRepo()
  try {
    const seen: string[] = []
    const ownTurn: boolean[] = []
    const driver = accountsDriver(seen, async (cwd, i, sent) => {
      if (i !== 0) return
      // A turn under way keeps its account: only a message that names another needs a turn of its own.
      for (const line of [picking('same', { account: 'Rom' }), picking('context', { context: 200_000 }), picking('to Dani', { account: 'Dani' })]) ownTurn.push(sent.ownTurn?.(line) ?? false)
      await appendInbox(inboxPath(cwd), picking('on Dani', { account: 'Dani' }))
      await appendInbox(inboxPath(cwd), { kind: 'message', text: 'and then' })
    })
    const session = await runSession(repo, { prompt: 'build it', driver, now: () => NOW, ...testSession() })
    assert.equal(session.status, 'done')
    assert.deepEqual(ownTurn, [false, false, true])
    // The line after it names none: the session stays on Dani's, which a limit alone moves it from.
    assert.deepEqual(seen, ['Rom -', 'Dani Dani', 'Dani -'])
    assert.equal((await findSession(repo, session.id))?.account, 'Dani')
    // What waited for it ended: the first line's account goes with the resume's first prompt.
    seen.length = 0
    await appendInbox(waitingPath(repo, session.id), picking('back to Rom', { account: 'Rom' }))
    await resumeSession(repo, { id: session.id, inbox: true, driver: accountsDriver(seen), now: () => NOW, ...testSession() })
    assert.deepEqual(seen, ['Rom Rom'])
  } finally {
    await removeRepo(repo)
  }
})
