import { PROJECTS } from '@openagt/hooks'
import type { AppRoute } from '@openagt/ui/plugin'
import { isRunId } from '@openagt/agent-driver'
import type { RunRef } from './engine/host.js'
import { sessionsHere } from './engine/here.js'
import { handedDownSettings } from './engine/profile.js'
import { EVENTS_ROUTE, STILL_EVERY_MS } from './events-address.js'
import { pageStream } from './log/stream.js'

/**
 * A session's events as its page follows them (`log/stream.ts`): `GET /_session-events?projectId=<id>&agentId=<id>&from=<line>`,
 * as Server-Sent Events, one JSON value per `data:` line, until the page goes away. A stream rather
 * than a call of the server part (`server.ts`), which answers once.
 *
 * The response ending is a clean close, said of a session that is not here: the page tells it from a
 * dropped connection, which it opens again, as it does one that failed here. A comment line now and
 * then says it is still there while the session writes nothing: a page that hears nothing for longer
 * takes it for dropped without a word, and opens it again.
 */
export const eventsRoute: AppRoute = {
  path: EVENTS_ROUTE,
  async handle(req, res) {
    if (req.method !== 'GET') return void res.writeHead(405, { 'content-type': 'text/plain', allow: 'GET' }).end('events are read here')
    const asked = new URL(req.url ?? '/', 'http://localhost').searchParams
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      // A proxy in front of the dashboard must not hold the lines back.
      'x-accel-buffering': 'no',
    })
    // The first line may be a while away: the headers go now.
    res.flushHeaders()
    const still = setInterval(() => void res.write(': still\n\n'), STILL_EVERY_MS)
    // Heard from the start: the page can go while the session is looked for.
    const gone = new AbortController()
    res.on('close', () => {
      clearInterval(still)
      gone.abort()
    })
    try {
      const run = await runAsked(asked)
      // A page that holds lines of the session says from where: it is sent the ones from there on.
      const from = Number(asked.get('from') ?? Number.NaN)
      if (run) for await (const event of pageStream(signal => sessionsHere().events(run, signal), gone.signal, Number.isInteger(from) && from >= 0 ? from : undefined)) res.write(`data: ${JSON.stringify(event)}\n\n`)
      res.end()
    } catch {
      res.destroy()
    }
  },
}

/** The session a page asks for: in the project `projectId`, on this computer's list, or in none where it names none. */
async function runAsked(asked: URLSearchParams): Promise<RunRef | undefined> {
  const id = asked.get('agentId')
  if (id === null || !isRunId(id)) return undefined
  const projectId = asked.get('projectId')
  if (projectId === null) return { id }
  const project = (await (await handedDownSettings()).get(PROJECTS)).find(record => record.id === projectId)
  return project && { id, project: { id: project.id, dir: project.path } }
}
