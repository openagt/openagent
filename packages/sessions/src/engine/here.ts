import { localHost, type LocalHostDeps, type LocalSessions } from './host.js'

let here: LocalSessions | undefined

/**
 * This computer's sessions, made with `deps` for this process: what the dashboard does as it starts, with its
 * plugins. {@link sessionsHere} answers these from here on. A demo scripts the sessions' processes, and a test
 * stands in for them.
 */
export function openSessions(deps: LocalHostDeps): LocalSessions {
  here = localHost(deps)
  return here
}

/**
 * This computer's sessions in this process, as {@link openSessions} made them: the dashboard lists them, and
 * sessions-ui's server part acts on the same ones, so a list read while a session changes is one list.
 */
export function sessionsHere(): LocalSessions {
  if (here === undefined) throw new Error("this process has not opened this computer's sessions (openSessions)")
  return here
}
