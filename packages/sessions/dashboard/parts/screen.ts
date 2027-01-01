import { screenAddress } from '../../src/in-dashboard/screen-address.js'

// A session's live screen, for a pane that shows one: what it shows, as the screen's own stream of
// bytes, and what the person did on it. OpenAgent passes both on (`screen-route.ts`).

/**
 * What the session's live screen shows, until `signal` ends it; nothing when the session has no live
 * screen, or it cannot be reached. The bytes are the screen's, to read as data and never to run.
 */
export async function watchScreen(projectId: string, sessionId: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | undefined> {
  const answer = await fetch(screenAddress('stream', projectId, sessionId), { signal }).catch(() => undefined)
  return answer?.ok && answer.body ? answer.body : undefined
}

/** The last input sent, once it is answered. */
let before: Promise<unknown> = Promise.resolve()

/**
 * Send the session's live screen what the person did on it, as JSON; whether the screen took it.
 * One after another: two letters sent side by side arrive in any order where the connection is
 * slow. Only the pointer's moves and the wheel wait for nothing, as they come faster than answers.
 */
export function sendToScreen(projectId: string, sessionId: string, input: unknown): Promise<boolean> {
  const send = (): Promise<boolean> =>
    fetch(screenAddress('input', projectId, sessionId), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }).then(
      answer => answer.ok,
      () => false,
    )
  const { type } = input as { type?: string }
  if (type === 'move' || type === 'scroll') return send()
  const sent = before.then(send)
  before = sent
  return sent
}
