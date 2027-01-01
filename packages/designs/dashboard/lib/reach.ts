import type { ModuleSession } from '@openagt/sessions/parts'
import type { ModuleHost } from '@openagt/ui/module'
import type { Design } from '../../src/design.js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { asksOf, owed, type Comment } from '../../src/thread.js'
import type { Reach } from '../CommentBox.js'
import { sessionName, useSession } from './list.js'

// The session a design's asks go to, as the server picks it (`send` in `../../src/server.ts`): the
// last one an ask went to, else the one that made the design; and what an ask does to it, in words.

/** The session an ask would go to: the last one an ask of the design went to, else the one that made it. */
export function askedSession(design: Pick<Design, 'session'> | undefined, comments: readonly Comment[]): string | undefined {
  const last = [...comments]
    .filter(comment => comment.sessions !== undefined && comment.sessions.length > 0)
    .sort((a, b) => (a.replies.at(-1)?.at ?? a.made).localeCompare(b.replies.at(-1)?.at ?? b.made))
    .at(-1)
  return last?.sessions?.at(-1) ?? design?.session
}

/** What sending an ask does to its session, by how it stands: none known, or gone, starts one. */
export function reachWords(session: Pick<ModuleSession, 'status' | 'title' | 'name' | 'ask'> | undefined | null): Reach {
  if (!session) return { name: 'a new session', words: 'It starts when you send this.' }
  // Quoted: a session is often named by what it was asked, which would read on as part of the sentence.
  const name = `the session “${sessionName(session)}”`
  if (session.status === 'running') return { name, words: 'This session is working, and reads this at its next step.' }
  if (session.status === 'waiting') return { name, words: 'This session is waiting for an answer, and gets this instead.' }
  return { name, words: 'This session is not running: sending this resumes it.' }
}

/**
 * The agent at work on a design's asks: its session's name, and Stop, which ends the turn it is in.
 * `waking`: an ask was just sent and is on its way, its session not seen at work yet (one that
 * ended takes a few seconds to wake, a new one to start).
 */
export interface AskWork {
  name: string
  waking?: true
  stop: () => Promise<{ ok: true } | { ok: false; error: string }>
}

/** What the agent at work is called while its session is not known yet (a new one starting). */
export const AN_AGENT = 'The agent'

/** The agent at work as a sentence names it: its session's name in quotes, once it is known. */
export const workerNamed = (name: string): string => (name === AN_AGENT ? AN_AGENT : `“${name}”`)

/**
 * How long a fresh ask is on its way: its session not seen at work in that time, nobody is at work
 * on it, and it is not answered.
 */
export const WAKING_MS = 30_000

/** When the newest ask that waits on the agent was sent; none when none waits. */
export function lastOwed(comments: readonly Comment[]): string | undefined {
  return comments
    .filter(owed)
    .map(comment => asksOf(comment).at(-1)!.at)
    .sort()
    .at(-1)
}

/** Whether `at` was less than `ms` ago, said again when that time is over. */
function useWithin(at: string | undefined, ms: number): boolean {
  const left = at === undefined ? 0 : Date.parse(at) + ms - Date.now()
  const [, setOver] = useState(0)
  useEffect(() => {
    if (left <= 0) return
    const timer = setTimeout(() => setOver(n => n + 1), left)
    return () => clearTimeout(timer)
    // `at` says when it is over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, ms])
  return left > 0
}

/**
 * The session a design's asks go to, read every little while: what the Ask card says. And, while
 * an ask waits on its answer, the agent at work on it (`work`): from the moment the ask is sent,
 * its session waking, then for as long as the session runs. The session is read every couple of
 * seconds then, so the canvas stops saying "Thinking…" soon after the answer. A session not seen at
 * work {@link WAKING_MS} after the ask, or stopped before it was, is not at work on it.
 */
export function useReach(host: ModuleHost, projectId: string, design: Design | undefined, comments: readonly Comment[]): { sessionId: string | undefined; session: ModuleSession | null | undefined; reach: Reach; work: AskWork | undefined } {
  const sessionId = askedSession(design, comments)
  const asked = lastOwed(comments)
  const session = useSession(host, projectId, sessionId, asked !== undefined ? 2_000 : 15_000)
  const running = session?.status === 'running'
  // The ask its session was seen at work on, or was stopped before it was: that one is on its way no more.
  const [taken, setTaken] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (running && asked !== undefined) setTaken(asked)
  }, [running, asked])
  const fresh = useWithin(asked, WAKING_MS)
  const waking = asked !== undefined && !running && fresh && taken !== asked
  const now = useRef({ sessionId, asked, waking })
  now.current = { sessionId, asked, waking }
  // A page left has nothing on its way.
  useEffect(() => () => void (now.current = { ...now.current, waking: false }), [])
  const stop = useCallback(async (): Promise<{ ok: true } | { ok: false; error: string }> => {
    const stopNow = async (): Promise<{ ok: true } | { ok: false; error: string }> => (now.current.sessionId === undefined ? { ok: false, error: 'Could not stop the agent: its session has not started yet.' } : host.stopSession(projectId, now.current.sessionId))
    const { asked, waking } = now.current
    let done = await stopNow()
    if (!done.ok && waking) {
      // A session still waking may have nothing to stop yet: Stop waits until it is at work, or is found not to come, and stops it then.
      while (now.current.waking && now.current.asked === asked) await new Promise(resolve => setTimeout(resolve, 500))
      done = await stopNow()
    }
    // Stopped before it was seen at work: its ask is on its way no more.
    if (done.ok) setTaken(asked)
    return done
  }, [host, projectId])
  const name = asked === undefined || !(running || waking) ? undefined : session ? sessionName(session) : AN_AGENT
  const work = useMemo((): AskWork | undefined => (name === undefined ? undefined : { name, ...(waking ? { waking: true as const } : {}), stop }), [name, waking, stop])
  return { sessionId, session, reach: session === undefined && sessionId !== undefined ? undefined : reachWords(session), work }
}
