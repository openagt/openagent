import { sessionRows } from '../rows/rows.js'
import type { AgentMeta, AgentStatus } from '../rows/row.js'
import type { RpcHost } from '@openagt/ui/rpc'

/** The project the sessions with no project are listed in: ui's `NO_PROJECT`. */
export const NO_PROJECT = 'session'

/** One session of a project, as a module sees it: what a page or a card shows of a session, and no more. */
export interface ModuleAgent {
  /** The session's id, the one `ModuleHost.openAgent` takes. */
  id: string
  /** The session's branch, the name the agent gave its work, when its record carries one. */
  name?: string
  /** What the session was asked, as typed or as queued; absent when its record carries none. */
  ask?: string
  /** How it stands. */
  status: AgentStatus
  /** ISO 8601. */
  startedAt: string
  /** ISO 8601, once it ended. */
  endedAt?: string
  /** Running, since when its agent's turn is over and it waits, idle, on commands in the background (ISO 8601): it reads "In background". */
  backgroundSince?: string
  /** Its short name, as a list of sessions shows it. */
  title?: string
  /** Whose session it is, by the email its record is kept under. */
  person?: string
  /** What it cost so far, in US dollars. */
  cost?: number
  /** The coding agent that runs it, by its id, its model, and how hard it thinks (`high`). */
  driver?: string
  model?: string
  effort?: string
  /** Its pull request, with how it stands as the git host last said (`merged`: the sidebar's merged session), once read. */
  pr?: { number: number; url: string; state?: AgentMeta['prState'] }
  /**
   * Every pull request of the session, each once, as its row in the sidebar marks them: the ones it
   * opened before, the one its record names now ({@link pr}), then its copies' of other
   * repositories (`repo`, the copy's name), each with how it stands once read. Absent with none.
   */
  prs?: { number: number; url: string; state?: AgentMeta['prState']; repo?: string }[]
  /**
   * The project the session is in, by id, when it is not the one its list was asked of: a session with
   * no project listed under a project it has a copy of (`projectsUnder`). Opened as that one's.
   */
  in?: string
}

/**
 * Which of a project's sessions a module asks for, when not all of them: a project keeps every session it
 * ever made, hundreds, and a card shows a few.
 */
export interface ModuleAgentsWanted {
  /** These sessions only, by id: the ones holding a claim. */
  ids?: string[]
}

/** A session as a module sees it. */
export function moduleAgentOf(agent: AgentMeta): ModuleAgent {
  return {
    id: agent.id,
    status: agent.status,
    startedAt: agent.startedAt,
    ...(agent.branch ? { name: agent.branch } : {}),
    ...(agent.intent ? { ask: agent.intent } : {}),
    ...(agent.endedAt ? { endedAt: agent.endedAt } : {}),
    ...(agent.backgroundSince !== undefined ? { backgroundSince: agent.backgroundSince } : {}),
    ...(agent.title ? { title: agent.title } : {}),
    ...(agent.person ? { person: agent.person } : {}),
    ...(agent.cost !== undefined ? { cost: agent.cost } : {}),
    ...(agent.driver ? { driver: agent.driver } : {}),
    ...(agent.model ? { model: agent.model } : {}),
    ...(agent.effort ? { effort: agent.effort } : {}),
    ...(agent.pr ? { pr: { ...agent.pr, ...(agent.prState ? { state: agent.prState } : {}) } } : {}),
    ...prsOf(agent),
    ...(agent.under ? { in: NO_PROJECT } : {}),
  }
}

/** Every pull request of a session, in the order {@link ModuleAgent.prs} says. */
function prsOf(agent: AgentMeta): Pick<ModuleAgent, 'prs'> {
  const own = agent.pr
  const earlier = (agent.earlierPrs ?? []).filter(pr => pr.url !== own?.url).map(({ number, url, state }) => ({ number, url, ...(state ? { state } : {}) }))
  const copies = (agent.copyPrs ?? []).map(({ number, url, state, repo }) => ({ number, url, repo, ...(state ? { state } : {}) }))
  const prs = [...earlier, ...(own ? [{ number: own.number, url: own.url, ...(agent.prState ? { state: agent.prState } : {}) }] : []), ...copies]
  return prs.length > 0 ? { prs } : {}
}

/** The sessions a module asked for, as it sees them. */
export function moduleAgents(agents: readonly AgentMeta[], wanted: ModuleAgentsWanted = {}): ModuleAgent[] {
  const ids = wanted.ids ? new Set(wanted.ids) : undefined
  return agents.filter(agent => !ids || ids.has(agent.id)).map(moduleAgentOf)
}

/**
 * The sessions of the project a call is in, or the ones with no project, that a module asks for, newest first. A
 * session with no project that has a copy of the project is the project's too, after its own.
 */
export async function agentsHere(host: Pick<RpcHost, 'plugins' | 'projects' | 'project'>, wanted: ModuleAgentsWanted): Promise<ModuleAgent[]> {
  const project = await host.project()
  if (!project) return moduleAgents(await sessionRows(host, undefined), wanted)
  const [own, others] = await Promise.all([sessionRows(host, project), sessionRows(host, undefined).catch((): AgentMeta[] => [])])
  return moduleAgents([...own, ...others.filter(agent => agent.under?.some(({ id }) => id === project.id))], wanted)
}
