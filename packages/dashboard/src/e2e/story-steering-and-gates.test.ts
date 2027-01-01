import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { makeWorld, waitFor, release } from './harness.js'

// The steering stories (README.md): everything the user does TO a session — answer its question (through
// ask's server part), say something to it, stop it — reaches the session through this computer's sessions, which go
// through what the session reads: the inbox file in the session's checkout while it works, a resume once
// it has ended, a signal to the pid on its card. The observable answer comes back through the session's
// own diary.

test('answer a waiting session’s question from Waiting on human; the answer resumes the same session (#304/#1455/#1774)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const sessionId = await world.startSession(project, 'ask before wiring up auth')
    const tail = await world.tailSession(project, sessionId)

    // The session's turn ends on a question, so the session ends `waiting`, its checkout kept: the full
    // question (title, options, recommendation) is on the feed, and "Waiting on human" lists it
    // against this session.
    const gate = await waitFor(() => tail.events.find(e => e.kind === 'choice'), 'the question')
    assert.equal(gate.kind, 'choice')
    if (gate.kind !== 'choice') return
    assert.deepEqual(gate.options.map(o => o.label), ['Left', 'Right'])
    await world.waitSession(project, sessionId, 'waiting')
    assert.notEqual(await world.folder(project, sessionId), null, 'a waiting session keeps its checkout')
    const waiting = await waitFor(
      async () => (await rpc.onWaiting()).items.find(item => item.words === 'Needs answer' && item.session === sessionId),
      'Waiting on human to list the waiting session',
    )
    assert.equal(waiting.projectId, project.id)
    assert.equal(waiting.detail, 'Which way?')
    assert.equal(waiting.id, `${sessionId}:${gate.id}`)

    // The answer is ask's, as its card sends it: a pick that is not one of the question's options
    // is refused, and nothing is resumed.
    const answer = async (picked: string) => {
      const called = await rpc.callModule(project.id, '@openagt/ask', 'answer', { sessionId, question: gate.id, picked })
      return called.ok ? called.output : called
    }
    assert.deepEqual(await answer('no-such-option'), { ok: false, error: 'every pick must be one of the question\'s options' })

    // The user picks an option: the session is resumed with the chosen label, and
    // the same session goes on to done, under the same id, in the same diary.
    const right = gate.options.find(o => o.label === 'Right')!
    assert.deepEqual(await answer(right.id), { ok: true, said: 'You paused to ask: "Which way?". The user chose: Right. Continue with that decision.' })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: sessionId, answer: 'Right' })
    await world.waitSession(project, sessionId, 'done')
    await world.waitRetired(project, sessionId)
    const replay = await world.log(project, sessionId)
    assert.ok(replay.some(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text.includes('The user chose: Right')), 'the resumed turn carried the answer')

    // Answered means gone from "Waiting on human", and the question no longer open to a second answer.
    assert.equal((await rpc.onWaiting()).items.some(item => item.words === 'Needs answer' && item.session === sessionId), false)
    assert.deepEqual(await answer(right.id), { ok: false, error: 'This question is no longer open.' })
  } finally {
    await world.close()
  }
})

test('say something to a working session: the message is its next turn; said to an ended session, it resumes it (#714/#1774)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const sessionId = await world.startSession(project, 'hold: build the dashboard page')
    await world.waitSession(project, sessionId, 'running')

    // Said while the session is certainly working: the line waits in the session's inbox, nothing is resumed,
    // and the session takes it when its turn ends, as a turn of its own.
    assert.deepEqual(await world.callSessions(project.id, 'message', { sessionId, text: 'Also add a logout button' }), { ok: true })
    assert.equal((await world.hostCalls()).filter(call => call.call === 'resume').length, 0)
    await release(project, sessionId)
    await world.waitSession(project, sessionId, 'done')
    await world.waitRetired(project, sessionId)
    const first = await world.log(project, sessionId)
    assert.ok(first.some(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text.includes('Also add a logout button')), 'the message became a turn')

    // Said once the session has ended: the same session is resumed with the text.
    assert.deepEqual(await world.callSessions(project.id, 'message', { sessionId, text: 'One more thing' }), { ok: true })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: sessionId, text: 'One more thing' })
    await waitFor(async () => {
      const events = await world.log(project, sessionId)
      return events.some(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text.includes('One more thing')) ? true : undefined
    }, 'the resumed turn to reach the session\'s diary')
    // With the session's "Auto" changed, the new level goes with the words to the resume.
    await world.waitSession(project, sessionId, 'done')
    await world.waitRetired(project, sessionId)
    assert.deepEqual(await world.callSessions(project.id, 'message', { sessionId, text: 'Ship it', publish: 'pr' }), { ok: true })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: sessionId, text: 'Ship it', publish: 'pr' })
    assert.deepEqual(await world.callSessions(project.id, 'message', { sessionId, text: 'Ship it', publish: 'push' }), { ok: false, error: 'unknown publish level' })
    assert.equal((await world.sessions(project)).filter(r => r.id === sessionId).length, 1, 'one session, one row')
  } finally {
    await world.close()
  }
})

test('stop a session; its checkout is reclaimed, then the session is deleted (#737/#1032/E5)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const sessionId = await world.startSession(project, 'hold: long experiment')
    const tail = await world.tailSession(project, sessionId)
    await world.waitSession(project, sessionId, 'running')

    // Stop is a signal to the pid the session's card names: the session ends `stopped`, not failed.
    assert.deepEqual(await world.callSessions(project.id, 'stop', { sessionId }), { ok: true })
    const end = await waitFor(() => tail.events.find(e => e.kind === 'end'), 'the end event')
    assert.equal(end.kind === 'end' && end.stopped, true)
    tail.stop()
    await world.waitSession(project, sessionId, 'stopped')

    // One rule (E5): the checkout goes once its work is on the remote, whatever the session did.
    await world.waitRetired(project, sessionId)
    assert.equal(await world.folder(project, sessionId), null, 'no checkout of its own is left')
    assert.ok((await world.sessions(project)).some(r => r.id === sessionId && r.status === 'stopped'), 'the session\'s row survives')

    // Delete is the destructive sibling: the row itself disappears from the dashboard, and the page takes its pin with it.
    await rpc.pinSession(sessionId, true)
    assert.deepEqual((await rpc.onPreferences()).pinnedSessions, [sessionId])
    const deleted = await world.callSessions(project.id, 'remove', { sessionId })
    assert.equal(deleted.ok, true, `delete failed: ${'error' in deleted ? deleted.error : ''}`)
    assert.equal((await world.sessions(project)).some(r => r.id === sessionId), false)
    await rpc.unpinDeleted(sessionId)
    assert.equal((await rpc.onPreferences()).pinnedSessions, undefined)
  } finally {
    await world.close()
  }
})

test('a Stop pressed while the session is still starting stops it once its card names its process', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    // The sessions answered the session's id; the session is still making its checkout, so no card names its pid yet.
    const sessionId = await world.startSession(project, 'hold: long experiment')
    assert.deepEqual(await world.callSessions(project.id, 'stop', { sessionId }), { ok: true })
    await world.waitSession(project, sessionId, 'stopped')
  } finally {
    await world.close()
  }
})

test('a waiting session’s kept checkout can be removed by hand (#737)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const sessionId = await world.startSession(project, 'ask and wait')
    await world.waitSession(project, sessionId, 'waiting')
    // The record lands a moment after the card says `waiting`; removing the checkout before it
    // does would take away the only copy there is.
    await world.waitRecorded(project, sessionId)
    // git-branches' read of the checkout a session kept: what offers Remove worktree.
    const kept = async () => {
      const read = await rpc.callModule(project.id, '@openagt/git-branches', 'checkout', { sessionId })
      return read.ok && (read.output as { kept: boolean }).kept
    }
    await waitFor(async () => ((await kept()) ? true : undefined), 'the kept checkout to be offered removing')
    // git-branches' Remove worktree, in the session's menu.
    const removed = await rpc.callModule(project.id, '@openagt/git-branches', 'removeCheckout', { sessionId })
    assert.equal(removed.ok && (removed.output as { ok: boolean }).ok, true, `remove failed: ${JSON.stringify(removed)}`)
    assert.equal(await kept(), false)
    assert.ok((await world.sessions(project)).some(r => r.id === sessionId && r.status === 'waiting'), 'the session\'s row survives, still waiting')
  } finally {
    await world.close()
  }
})
