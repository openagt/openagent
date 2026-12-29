import type { ActivityRead } from '../../src/in-dashboard/activity.js'
import type { ModuleAgent, ModuleAgentsWanted } from '../../src/in-dashboard/module-agents.js'
import { projectSessions, sessionsServer } from './server.js'

export type { Activity as ActivityItem, ActivityRead } from '../../src/in-dashboard/activity.js'
export type { ModuleAgent, ModuleAgentsWanted } from '../../src/in-dashboard/module-agents.js'

/** How long one card's answer serves another asking the same: the Overview's cards ask at once, then on their own clocks. */
const SHARED_MS = 3000

/** Each question as last asked: the answer, or the read on its way, and when it was asked. */
const lastRead = new Map<string, { at: number; agents: Promise<ModuleAgent[]> }>()

/**
 * A project's sessions for a module's page or card: the ones running, and the recorded ones. `wanted` narrows them to
 * the ones a card shows (those holding a claim): a project keeps hundreds, and the page reads every one asked for. A
 * read on its way, or one answered within {@link SHARED_MS}, for the same question is the answer, so two cards
 * asking at once ask the daemon once.
 */
export function readAgents(projectId: string, wanted: ModuleAgentsWanted = {}): Promise<ModuleAgent[]> {
  const key = JSON.stringify([projectId, wanted.ids ?? null])
  const last = lastRead.get(key)
  if (last && Date.now() - last.at < SHARED_MS) return last.agents
  const read = { at: Date.now(), agents: projectSessions.listed(projectId, wanted) }
  lastRead.set(key, read)
  // A failed read is not handed to the next asker.
  read.agents.catch(() => void (lastRead.get(key) === read && lastRead.delete(key)))
  return read.agents
}

/**
 * The sessions that started or ended lately, in every project of this computer's, with the projects
 * the read reached whole: what a part that tells of activity compares.
 */
export function readActivity(): Promise<ActivityRead> {
  return sessionsServer.activity({})
}
