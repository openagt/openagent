import type { StartedInResult } from './dashboard/types.js'
import { ownUrl } from './dashboard/vm-address.js'
import { readSecureAddress } from '@openagt/hooks/secure-address'
import { readTeam, teamPath } from '@openagt/hooks'

/**
 * A second `openagent` on a port a dashboard already listens on (#2141): it asks that port whether
 * it is OpenAgent's, and if it is, hands it the folder it was started in. Binding first and asking
 * only on `EADDRINUSE` leaves the common start as it was, with no race between a look and a bind.
 *
 * The call is a plain RPC: with no `Origin` and a loopback `Host`, the dashboard's guards let it
 * by, as they let any program on this computer call any of its RPCs; in Team mode it shows the
 * team file's key, which only this computer's person can read.
 */

/**
 * What the port answered: OpenAgent's dashboard, the URL to open it at, its version and the
 * folder's project; or something else. The URL is the secure address's when this computer has
 * one (#1919), since every dashboard started here answers it, unless that is its VM's.
 */
export type JoinedDashboard =
  | { joined: true; url: string; version: string; project?: StartedInResult }
  | { joined: false }

/** Hand `folder`, the one `openagent` was typed in, to the dashboard on `port` of this computer: it makes it a project when it is in a repository. */
export async function joinRunningDashboard(port: number, folder: string | undefined, env: NodeJS.ProcessEnv = process.env): Promise<JoinedDashboard> {
  const url = `http://127.0.0.1:${port}`
  // Asked first with no folder, which a dashboard answers at once, so a program that holds the port
  // and never answers is given up on; adding a folder runs its open hooks, however long they take.
  // In Team mode the dashboard lets a program of this computer's by with the team file's key.
  const team = await readTeam(teamPath(env))
  const key = team.on ? team.localKey : undefined
  const running = await startedAgain(url, null, key, AbortSignal.timeout(3000))
  const answer = running && folder !== undefined ? await startedAgain(url, folder, key) : running
  if (!answer) return { joined: false }
  const secure = await readSecureAddress(env).catch(() => undefined)
  return { joined: true, url: ownUrl(env, port, secure && `https://${secure.name}`) ?? url, version: answer.version, ...(answer.project ? { project: answer.project } : {}) }
}

/** What the dashboard at `url` answers when handed `folder`; undefined when no OpenAgent dashboard answers there. */
async function startedAgain(url: string, folder: string | null, key: string | undefined, signal?: AbortSignal): Promise<{ version: string; project?: StartedInResult } | undefined> {
  try {
    const res = await fetch(`${url}/_rpc/sendStartedAgain`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify([folder]),
      signal: signal ?? null,
    })
    if (!res.ok) return undefined
    const { ret } = (await res.json()) as { ret?: { version?: unknown; project?: StartedInResult } }
    if (typeof ret?.version !== 'string') return undefined
    return { version: ret.version, ...(ret.project ? { project: ret.project } : {}) }
  } catch {
    // Refused, silent, or not JSON: no OpenAgent dashboard answers there.
    return undefined
  }
}
