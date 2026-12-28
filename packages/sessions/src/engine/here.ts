import { localHost, type LocalHostDeps, type LocalSessions } from './host.js'

let here: LocalSessions | undefined

/**
 * This computer's sessions in this process: the dashboard is given them (`@openagt/dashboard`), and
 * the server part acts on the same ones (`server.ts`), so a list read while a session changes is one
 * list. Given `deps`, they are made with them from here on: a demo scripts the sessions' processes,
 * and a test stands in for them.
 */
export function sessionsHere(deps?: LocalHostDeps): LocalSessions {
  if (here === undefined || deps !== undefined) here = localHost(deps)
  return here
}
