import { readRows } from '../rows/row.js'
import { sessionsOf } from '../engine/sessions-of.js'
import type { ProjectRef } from '@openagt/plugins'
import type { AppContext } from '@openagt/ui/plugin'

/**
 * When a project was last active: its newest session's last word, none for a project with no session.
 * The sessions are the history (B3): it used to be the newest of those and the latest `LOGS.md`
 * entry, a committed re-narration of the same sessions that could only ever be older.
 */
export async function lastActive(project: ProjectRef, { plugins }: Pick<AppContext, 'plugins'>): Promise<string | undefined> {
  const sessions = await readRows(sessionsOf(plugins), project)
  // ISO timestamps sort chronologically.
  return sessions
    .map(session => session.updatedAt || session.startedAt)
    .filter(Boolean)
    .sort()
    .at(-1)
}
