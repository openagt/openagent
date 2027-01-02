import { readCard, readSessionDiary, sessionIdsOf, startOfId, type RecordsReader } from '@openagt/sessions'

// Which skills a project's agents used, as their sessions' records tell it: a skill an agent loaded
// (its agent provider's Skill step, kept in the session's diary), and a skill a session was started with (its
// ask is the skill's command, `/work-queue`). Only the sessions of the days asked for are read: an id
// says when its session started, so the rest are passed over unread.

/** One skill's use, as `logs skills` says it. */
export interface SkillUse {
  skill: string
  /** How many times agents loaded it, or a session was started with it. */
  uses: number
  /** In how many sessions. */
  sessions: number
  /** When it was last used, ISO. */
  lastAt: string
}

/** The skill a session was started with: its ask's command, `/work-queue …` is work-queue. */
const COMMAND = /^\/([a-z0-9][a-z0-9-]*)(?:\s|$)/

/** Each skill used under `dir` since `since`, the most used first. */
export async function skillUseOf(reader: RecordsReader, dir: string, since: number): Promise<SkillUse[]> {
  const bySkill = new Map<string, SkillUse & { inSessions: Set<string> }>()
  const used = (skill: string, session: string, at: string): void => {
    const known = bySkill.get(skill) ?? { skill, uses: 0, sessions: 0, lastAt: at, inSessions: new Set<string>() }
    known.uses++
    known.inSessions.add(session)
    if (at > known.lastAt) known.lastAt = at
    bySkill.set(skill, known)
  }
  for (const person of await reader.list(dir)) {
    for (const id of await sessionIdsOf(reader, dir, person)) {
      if (!(startOfId(id) >= since)) break
      const started = new Date(startOfId(id)).toISOString()
      const card = await readCard(reader, dir, { person, id })
      const command = card?.intent ? COMMAND.exec(card.intent.trim())?.[1] : undefined
      if (command) used(command, id, started)
      for (const line of await readSessionDiary(reader, dir, { person, id })) {
        const step = line as { kind: string; label?: unknown; detail?: unknown; at?: unknown }
        if (step.kind === 'action' && step.label === 'Skill' && typeof step.detail === 'string' && step.detail) used(step.detail, id, typeof step.at === 'string' ? step.at : started)
      }
    }
  }
  return [...bySkill.values()].map(({ inSessions, ...use }) => ({ ...use, sessions: inSessions.size })).sort((a, b) => b.uses - a.uses || b.lastAt.localeCompare(a.lastAt))
}
