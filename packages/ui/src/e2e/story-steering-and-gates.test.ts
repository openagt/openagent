import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { makeWorld, waitFor, release } from './harness.js'
import { onWaiting, onModuleAgents, onAgent, onRunCheckout } from '../dashboard-rpc/reads.js'
import { onPreferences, pinSession, unpinDeleted } from '../dashboard-rpc/preferences.js'
import { callModule } from '../dashboard-rpc/module-calls.js'

// The steering stories (README.md): everything the user does TO a run — answer its question (through
// ask's server part), say something to it, stop it — reaches the run through this computer's sessions, which go
// through what the run reads: the inbox file in the run's checkout while it works, a resume once
// it has ended, a signal to the pid on its card. The observable answer comes back through the run's
// own diary.

test('answer a waiting run’s question from Waiting on human; the answer resumes the same run (#304/#1455/#1774)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const agentId = await world.startAgent(project, 'ask before wiring up auth')
    const tail = await world.tailAgent(project, agentId)

    // The run's turn ends on a question, so the run ends `waiting`, its checkout kept: the full
    // question (title, options, recommendation) is on the feed, and "Waiting on human" lists it
    // against this run.
    const gate = await waitFor(() => tail.events.find(e => e.kind === 'choice'), 'the question')
    assert.equal(gate.kind, 'choice')
    if (gate.kind !== 'choice') return
    assert.deepEqual(gate.options.map(o => o.label), ['Left', 'Right'])
    await world.waitAgent(project, agentId, 'waiting')
    assert.notEqual(await rpc(onRunCheckout)(project.id, agentId), null, 'a waiting run keeps its checkout')
    const waiting = await waitFor(
      async () => (await rpc(onWaiting)()).items.find(item => item.words === 'Needs answer' && item.run === agentId),
      'Waiting on human to list the waiting run',
    )
    assert.equal(waiting.projectId, project.id)
    assert.equal(waiting.detail, 'Which way?')
    assert.equal(waiting.id, `${agentId}:${gate.id}`)

    // The answer is ask's, as its card sends it: a pick that is not one of the question's options
    // is refused, and nothing is resumed.
    const answer = async (picked: string) => {
      const called = await rpc(callModule)(project.id, '@openagt/ask', 'answer', { agentId, question: gate.id, picked })
      return called.ok ? called.output : called
    }
    assert.deepEqual(await answer('no-such-option'), { ok: false, error: 'every pick must be one of the question\'s options' })

    // The user picks an option: the sessions resume the run with the chosen label, and
    // the same run goes on to done, under the same id, in the same diary.
    const right = gate.options.find(o => o.label === 'Right')!
    assert.deepEqual(await answer(right.id), { ok: true, said: 'You paused to ask: "Which way?". The user chose: Right. Continue with that decision.' })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: agentId, answer: 'Right' })
    await world.waitAgent(project, agentId, 'done')
    await world.waitRetired(project, agentId)
    const { events: replay } = await rpc(onAgent)(project.id, agentId)
    assert.ok(replay.some(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text.includes('The user chose: Right')), 'the resumed turn carried the answer')

    // Answered means gone from "Waiting on human", and the question no longer open to a second answer.
    assert.equal((await rpc(onWaiting)()).items.some(item => item.words === 'Needs answer' && item.run === agentId), false)
    assert.deepEqual(await answer(right.id), { ok: false, error: 'that question is no longer open' })
  } finally {
    await world.close()
  }
})

test('say something to a working run: the message is its next turn; said to an ended run, it resumes it (#714/#1774)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const agentId = await world.startAgent(project, 'hold: build the dashboard page')
    await world.waitAgent(project, agentId, 'running')

    // Said while the run is certainly working: the line waits in the run's inbox, nothing is resumed,
    // and the run takes it when its turn ends, as a turn of its own.
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'Also add a logout button' }), { ok: true })
    assert.equal((await world.hostCalls()).filter(call => call.call === 'resume').length, 0)
    await release(project, agentId)
    await world.waitAgent(project, agentId, 'done')
    await world.waitRetired(project, agentId)
    const { events: first } = await rpc(onAgent)(project.id, agentId)
    assert.ok(first.some(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text.includes('Also add a logout button')), 'the message became a turn')

    // Said once the run has ended: the sessions resume the same run with the text.
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'One more thing' }), { ok: true })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: agentId, text: 'One more thing' })
    await waitFor(async () => {
      const { events } = await rpc(onAgent)(project.id, agentId)
      return events.some(e => e.kind === 'driver' && e.event.type === 'text' && e.event.text.includes('One more thing')) ? true : undefined
    }, 'the resumed turn to reach the run\'s diary')
    // With the session's "Auto" changed, the new level goes with the words to the resume.
    await world.waitAgent(project, agentId, 'done')
    await world.waitRetired(project, agentId)
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'Ship it', publish: 'pr' }), { ok: true })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: agentId, text: 'Ship it', publish: 'pr' })
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'Ship it', publish: 'push' }), { ok: false, error: 'unknown publish level' })
    assert.equal((await rpc(onModuleAgents)(project.id)).filter(r => r.id === agentId).length, 1, 'one run, one row')
  } finally {
    await world.close()
  }
})

test('stop a run; its checkout is reclaimed, then the run is deleted (#737/#1032/E5)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const agentId = await world.startAgent(project, 'hold: long experiment')
    const tail = await world.tailAgent(project, agentId)
    await world.waitAgent(project, agentId, 'running')

    // Stop is a signal to the pid the run's card names: the run ends `stopped`, not failed.
    assert.deepEqual(await world.sessions(project.id, 'stop', { agentId }), { ok: true })
    const end = await waitFor(() => tail.events.find(e => e.kind === 'end'), 'the end event')
    assert.equal(end.kind === 'end' && end.stopped, true)
    tail.stop()
    await world.waitAgent(project, agentId, 'stopped')

    // One rule (E5): the checkout goes once its work is on the remote, whatever the run did.
    await world.waitRetired(project, agentId)
    assert.equal(await rpc(onRunCheckout)(project.id, agentId), null, 'no checkout of its own is left')
    assert.ok((await rpc(onModuleAgents)(project.id)).some(r => r.id === agentId && r.status === 'stopped'), 'the run\'s row survives')

    // Delete is the destructive sibling: the row itself disappears from the dashboard, and the page takes its pin with it.
    await rpc(pinSession)(agentId, true)
    assert.deepEqual((await rpc(onPreferences)()).pinnedRuns, [agentId])
    const deleted = await world.sessions(project.id, 'remove', { agentId })
    assert.equal(deleted.ok, true, `delete failed: ${'error' in deleted ? deleted.error : ''}`)
    assert.equal((await rpc(onModuleAgents)(project.id)).some(r => r.id === agentId), false)
    await rpc(unpinDeleted)(agentId)
    assert.equal((await rpc(onPreferences)()).pinnedRuns, undefined)
  } finally {
    await world.close()
  }
})

test('a Stop pressed while the run is still starting stops it once its card names its process', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    // The sessions answered the run's id; the run is still making its checkout, so no card names its pid yet.
    const agentId = await world.startAgent(project, 'hold: long experiment')
    assert.deepEqual(await world.sessions(project.id, 'stop', { agentId }), { ok: true })
    await world.waitAgent(project, agentId, 'stopped')
  } finally {
    await world.close()
  }
})

test('a waiting run’s kept checkout can be removed by hand (#737)', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const agentId = await world.startAgent(project, 'ask and wait')
    await world.waitAgent(project, agentId, 'waiting')
    // The record lands a moment after the card says `waiting`; removing the checkout before it
    // does would take away the only copy there is.
    await world.waitRecorded(project, agentId)
    // git-branches' read of the checkout a run kept: what offers Remove worktree.
    const kept = async () => {
      const read = await rpc(callModule)(project.id, '@openagt/git-branches', 'checkout', { agentId })
      return read.ok && (read.output as { kept: boolean }).kept
    }
    await waitFor(async () => ((await kept()) ? true : undefined), 'the kept checkout to be offered removing')
    // git-branches' Remove worktree, in the session's menu.
    const removed = await rpc(callModule)(project.id, '@openagt/git-branches', 'removeCheckout', { agentId })
    assert.equal(removed.ok && (removed.output as { ok: boolean }).ok, true, `remove failed: ${JSON.stringify(removed)}`)
    assert.equal(await kept(), false)
    assert.ok((await rpc(onModuleAgents)(project.id)).some(r => r.id === agentId && r.status === 'waiting'), 'the run\'s row survives, still waiting')
  } finally {
    await world.close()
  }
})
