import { hostname } from 'node:os'
import { readRows, type AgentMeta, type AgentStatus } from '../rows/row.js'
import { sessionRows, type RowsOf } from '../rows/rows.js'
import { sessionsOf } from '../engine/sessions-of.js'
import type { ProjectRef } from '@openagt/plugins'
import { NO_PROJECT } from './module-agents.js'

// The sessions at work on this computer, across the projects: the Overview's At work card lists them
// (`atWork` of the server part), and the dashboard marks the projects they are in (`ui.working`).

/** One session at work, as the At work card shows it. */
export interface ActiveAgent {
  projectId: string
  projectName: string
  /** Which run this is (#738): a project can have several in flight, one per worktree. */
  agentId: string
  status: AgentStatus
  /** The coding agent it is on, by its id, and the account of that agent's, as its record last said. */
  driver?: string
  codingAccount?: string
  /** What the user asked to build (the agent's `scope` event). */
  intent?: string
  /** The session's short name, the branch it works on and when it started: what every list names a session by (`sessionName`). */
  title?: string
  /** Whether that name is being asked for ({@link AgentMeta.naming}). */
  naming?: true
  branch?: string
  startedAt: string
  scope?: string
  /** ISO timestamp of the agent's last event. */
  updatedAt?: string
  /** A session with no project: the projects it has a copy of, whose Overview lists it too (`projectsUnder`). */
  under?: { id: string; name: string }[]
}

/** Injectable readers so {@link buildAtWork} is unit-testable off disk. */
export interface AtWorkDeps {
  /** Every session of a project. */
  agents: (project: ProjectRef) => Promise<AgentMeta[]>
  /** The sessions with no project, each with the projects it is listed under. */
  sessions: () => Promise<AgentMeta[]>
  /** This computer's hostname; `node:os` in production. */
  host?: string
}

/**
 * The sessions at work: every one of each project's, one per worktree since #736, and the ones with
 * no project, the most recently updated first. Forgiving: a project whose sessions cannot be read
 * contributes none.
 */
export async function buildAtWork(projects: readonly ProjectRef[], { agents, sessions, host = hostname() }: AtWorkDeps): Promise<ActiveAgent[]> {
  const active: ActiveAgent[] = []
  // One entry per session across projects: two checkouts of one repository share their records, so
  // the same session is in both projects' lists; the first project to list it keeps it.
  const seen = new Set<string>()
  const add = (project: Pick<ProjectRef, 'id' | 'name'>, meta: AgentMeta): void => {
    // At work here: another computer's session is that computer's to show.
    if (meta.status !== 'running' || seen.has(meta.id) || (meta.host !== undefined && meta.host !== host)) return
    seen.add(meta.id)
    active.push({
      projectId: project.id,
      projectName: project.name,
      agentId: meta.id,
      status: meta.status,
      ...(meta.driver !== undefined ? { driver: meta.driver } : {}),
      ...(meta.codingAccount !== undefined ? { codingAccount: meta.codingAccount } : {}),
      ...(meta.intent ? { intent: meta.intent } : {}),
      ...(meta.title ? { title: meta.title } : {}),
      ...(meta.naming ? { naming: meta.naming } : {}),
      ...(meta.branch ? { branch: meta.branch } : {}),
      startedAt: meta.startedAt,
      ...(meta.updatedAt ? { updatedAt: meta.updatedAt } : {}),
      ...(meta.under && meta.under.length > 0 ? { under: meta.under } : {}),
    })
  }
  for (const project of projects) for (const meta of await agents(project).catch((): AgentMeta[] => [])) add(project, meta)
  // The sessions with no project are no project's sessions: each is named by the projects it has a copy of, as the sidebar names it.
  for (const meta of await sessions().catch((): AgentMeta[] => [])) add({ id: NO_PROJECT, name: (meta.under ?? []).map(project => project.name).join(', ') }, meta)
  return active.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
}

/** The sessions at work on this computer now. */
export async function atWorkHere(from: RowsOf): Promise<ActiveAgent[]> {
  return buildAtWork(await from.projects().catch(() => []), { agents: project => readRows(sessionsOf(from.plugins), project), sessions: () => sessionRows(from, undefined) })
}

/** The projects these sessions are at work in, each once: one with no project is at work in each it has a copy of too, as its list says. */
export function projectsAtWork(active: readonly ActiveAgent[]): string[] {
  return [...new Set(active.flatMap(agent => [agent.projectId, ...(agent.under ?? []).map(project => project.id)]))]
}
