import type { RunEvent, RunFeedEvent, RunRef } from '@openagt/hooks'
import { windowOf, withoutLongTexts, type LogWindowStart } from '../log-window.js'
import { contextProject, runHostOf } from './context.js'

// The live event stream behind the dashboard (#405): the selected run's events, as its host
// streams them (`RunHost.events`). Each one becomes one `send(event)`, which the mount writes out
// as one SSE frame. Runs, docs, and the project log come over the read-model RPCs (reads.ts).

/**
 * Follow one run's events: `send` is called per event until the returned stop function runs.
 * Returns undefined when there is nothing to stream (no run named, an unknown project, a host that
 * streams no events), which the mount ends as a clean close, mirroring the read model's empty
 * results rather than throwing at the client. The host's end-of-replay marker is passed on: what
 * comes after it is live.
 */
export async function streamAgentEvents(projectId: string, agentId: string | undefined, send: (value: RunFeedEvent) => void): Promise<(() => void) | undefined> {
  if (agentId === undefined) return undefined
  const at = await contextProject(projectId)
  if (!at) return undefined
  const run: RunRef = { id: agentId, ...(at.project ? { project: at.project } : {}) }
  const host = await runHostOf(run)
  if (!host.events) return undefined
  const stop = new AbortController()
  const events = host.events(run, stop.signal)
  void (async () => {
    for await (const event of events) send(event)
  })().catch(() => {})
  return () => stop.abort()
}

/** What the page's stream of a run carries: where the window it replays starts, then what the host's stream does. */
export type PageFeedEvent = RunFeedEvent | LogWindowStart

/**
 * Follow one run's events as its page does (`log-window.ts`): of the lines the run already has,
 * the last turn or so, or the ones from `from` on for a page that holds lines from there; then
 * every line after, as it is written. First comes where that window starts, before its lines; the
 * end-of-replay marker follows them. Every call comes without what it was given whole and what it
 * printed, which the page asks for when its row is opened (`onCallDetail`).
 */
export async function streamAgentWindow(projectId: string, agentId: string | undefined, send: (value: PageFeedEvent) => void, from?: number): Promise<(() => void) | undefined> {
  // The lines the run already has, until the host says they are all in.
  let replay: RunEvent[] | undefined = []
  return streamAgentEvents(projectId, agentId, event => {
    if (event.kind === 'partial') return send(event)
    if (event.kind !== 'stream-sync') return replay ? void replay.push(event) : send(withoutLongTexts(event))
    if (replay) {
      const { events, ...start } = windowOf(replay, from)
      replay = undefined
      send({ kind: 'stream-window', ...start })
      for (const each of events) send(each)
    }
    send(event)
  })
}
