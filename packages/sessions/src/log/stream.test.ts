import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { eventsSoFar, type SessionFeedEvent } from './stream.js'

/** A stream that brings `events`, then stays open until it is stopped, as a session's does. */
const streamOf = (...events: SessionFeedEvent[]) =>
  async function* (signal: AbortSignal): AsyncGenerator<SessionFeedEvent> {
    yield* events
    if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
  }

test("a session's events as they are now: what its stream carries up to the end-of-replay marker, without the message being written", async () => {
  assert.deepEqual(await eventsSoFar(streamOf({ kind: 'log', message: 'one' }, { kind: 'partial', text: 'wri' }, { kind: 'stream-sync' }, { kind: 'log', message: 'after' })), [{ kind: 'log', message: 'one' }])
})

test("a read of a session's events waits no longer than it is told to, and has what came by then", async () => {
  // No end-of-replay marker follows.
  assert.deepEqual(await eventsSoFar(streamOf({ kind: 'log', message: 'one' }), 20), [{ kind: 'log', message: 'one' }])
})
