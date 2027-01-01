import type { ActivityRead } from '../../src/in-dashboard/activity.js'
import type { ModuleSession, ModuleSessionsWanted } from '../../src/in-dashboard/module-sessions.js'
import { projectSessions, sessionsServer } from './server.js'

export type { Activity as ActivityItem, ActivityRead } from '../../src/in-dashboard/activity.js'
export type { ModuleSession, ModuleSessionsWanted } from '../../src/in-dashboard/module-sessions.js'

/** How long one card's answer serves another asking the same: the Overview's cards ask at once, then on their own clocks. */
const SHARED_MS = 3000

/** Each question as last asked: the answer, or the read on its way, and when it was asked. */
const lastRead = new Map<string, { at: number; sessions: Promise<ModuleSession[]> }>()

/**
 * A project's sessions for a module's page or card: the ones running, and the recorded ones. `wanted` narrows them to
 * the ones a card shows (those holding a claim): a project keeps hundreds, and the page reads every one asked for. A
 * read on its way, or one answered within {@link SHARED_MS}, for the same question is the answer, so two cards
 * asking at once ask OpenAgent once.
 */
export function readSessions(projectId: string, wanted: ModuleSessionsWanted = {}): Promise<ModuleSession[]> {
  const key = JSON.stringify([projectId, wanted.ids ?? null])
  const last = lastRead.get(key)
  if (last && Date.now() - last.at < SHARED_MS) return last.sessions
  const read = { at: Date.now(), sessions: projectSessions.listed(projectId, wanted) }
  lastRead.set(key, read)
  // A failed read is not handed to the next asker.
  read.sessions.catch(() => void (lastRead.get(key) === read && lastRead.delete(key)))
  return read.sessions
}

/**
 * The sessions that started or ended lately, in every project of this computer's, with the projects
 * the read reached whole: what a part that tells of activity compares.
 */
export function readActivity(): Promise<ActivityRead> {
  return sessionsServer.activity({})
}
