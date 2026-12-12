import type { ModuleAgent, ModuleHost } from '@openagt/ui/module'
import type { Design } from '../../src/design.js'
import { useMemo } from 'react'
import { owed, type Comment } from '../../src/thread.js'
import type { Reach } from '../CommentBox.js'
import { sessionName, useAgent } from './list.js'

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
export function reachWords(agent: Pick<ModuleAgent, 'status' | 'title' | 'name' | 'ask'> | undefined | null): Reach {
  if (!agent) return { name: 'a new session', words: 'The one that made the design is gone: this starts a new one' }
  const name = sessionName(agent)
  if (agent.status === 'running') return { name, words: 'It is working: it reads this between two steps' }
  if (agent.status === 'waiting') return { name, words: 'It waits on an answer: this is its next message' }
  return { name, words: 'It ended: this wakes it' }
}

/** The agent at work on a design's asks: its session's name, and Stop, which ends the turn it is in. */
export interface AskWork {
  name: string
  stop: () => Promise<{ ok: true } | { ok: false; error: string }>
}

/**
 * The session a design's asks go to, read every little while: what the Ask card says. And, while
 * an ask waits on its answer and the session runs, the agent at work on it (`work`): the session
 * is read every couple of seconds then, so the canvas says "Thinking…" soon after an ask is sent
 * and stops saying it soon after the answer.
 */
export function useReach(host: ModuleHost, projectId: string, design: Design | undefined, comments: readonly Comment[]): { session: string | undefined; agent: ModuleAgent | null | undefined; reach: Reach; work: AskWork | undefined } {
  const session = askedSession(design, comments)
  const owing = comments.some(owed)
  const agent = useAgent(host, projectId, session, owing ? 2_000 : 15_000)
  const working = owing && session !== undefined && agent?.status === 'running' ? sessionName(agent) : undefined
  const work = useMemo((): AskWork | undefined => (working === undefined || session === undefined ? undefined : { name: working, stop: () => host.stopRun(projectId, session) }), [host, projectId, session, working])
  return { session, agent, reach: agent === undefined && session !== undefined ? undefined : reachWords(agent), work }
}
