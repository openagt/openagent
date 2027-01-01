import { readAgents, type ModuleAgent } from '@openagt/sessions/parts'
import { useEffect, useRef, useState } from 'react'
import { isUnreachable, sessionsAgain, usePolled, type ModuleHost } from '@openagt/ui/module'
import type { DesignRead, DesignStatus } from '../../src/design.js'
import type { Comment } from '../../src/thread.js'
import { designsClient } from './client.js'

// The designs of the Designs page: each project's, with the names of the sessions that made them;
// and the page's filters over them.

/** A design of one project's, as the page shows it. */
export interface ProjectDesign extends DesignRead {
  projectId: string
  projectName: string
}

/** The sessions a page names, by id: the name a list of sessions gives each. */
export type SessionNames = Readonly<Record<string, string>>

/** A session's name, as a list of sessions says it. */
export function sessionName(agent: Pick<ModuleAgent, 'title' | 'ask'>): string {
  return agent.title ?? (agent.ask?.split('\n')[0]?.slice(0, 60) || 'Untitled session')
}

/** What stands where a session's name would, for one no longer on this OpenAgent: never its id, which says nothing to a person. */
export const GONE_SESSION = 'a session that is gone'

/** One project's designs, and the names of the sessions that made them; or why they could not be read. */
export async function projectDesigns(host: ModuleHost, project: { id: string; name: string }): Promise<{ designs: ProjectDesign[]; sessions: Record<string, string>; error?: string }> {
  let listed: DesignRead[]
  try {
    listed = await designsClient(host).list(project.id, {})
  } catch (err) {
    // OpenAgent did not answer: the page keeps what it showed and asks again.
    if (isUnreachable(err)) throw err
    return { designs: [], sessions: {}, error: err instanceof Error ? err.message : String(err) }
  }
  const ids = [...new Set(listed.flatMap(design => (design.design?.session !== undefined ? [design.design.session] : [])))]
  const agents = ids.length === 0 ? [] : await readAgents(project.id, { ids }).catch((): ModuleAgent[] => [])
  return {
    designs: listed.map(design => ({ ...design, projectId: project.id, projectName: project.name })),
    sessions: Object.fromEntries(agents.map(agent => [agent.id, sessionName(agent)])),
  }
}

/** Which designs the page shows: all, or those where one status stands. */
export type StatusFilter = DesignStatus | null

/** The designs a status and a search keep: the search finds a design by its title, its folder, who asked and its session's name. */
export function filterDesigns<D extends ProjectDesign>(designs: readonly D[], status: StatusFilter, search: string, sessions: SessionNames): D[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return designs.filter(design => {
    if (status !== null && design.design?.status !== status) return false
    if (words.length === 0) return true
    const session = design.design?.session
    const text = [design.design?.title, design.folder, design.design?.asked, session === undefined ? undefined : sessions[session], design.projectName].filter(Boolean).join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
}

/** How many designs stand at each status. */
export function statusCounts(designs: readonly DesignRead[]): Record<DesignStatus, number> {
  const counts: Record<DesignStatus, number> = { open: 0, picked: 0, built: 0 }
  for (const design of designs) if (design.design) counts[design.design.status]++
  return counts
}

/** Sessions of a project, by id: what the comments of a design say of the sessions they went to and their answers came from. */
export type Sessions = Readonly<Record<string, ModuleAgent>>

/** The sessions `ids`, read every little while: the ones a design's comments went to, and their answers came from. */
export function useSessions(host: ModuleHost, projectId: string, ids: readonly string[]): Sessions {
  const key = [...new Set(ids)].sort().join(',')
  const [missing, setMissing] = useState(false)
  const since = useRef({ key, at: Date.now() })
  if (since.current.key !== key) since.current = { key, at: Date.now() }
  const { value } = usePolled<Sessions>(
    key === '' ? null : async () => Object.fromEntries((await readAgents(projectId, { ids: key.split(',') })).map(agent => [agent.id, agent])),
    {},
    // A session just started may not be listed yet: asked again soon, until it is.
    missing ? SOON_MS : 30_000,
    [projectId, key],
    'previous',
    sessionsAgain(projectId),
  )
  useEffect(() => setMissing(key !== '' && key.split(',').some(id => !(id in value)) && Date.now() - since.current.at < SOON_FOR_MS), [key, value])
  return value
}

/** How soon a read of sessions is made again when one asked for is not listed yet. */
const SOON_MS = 4_000
/** How long after a session is named it is looked for that soon: a gone one is not asked for every few seconds for good. */
const SOON_FOR_MS = 60_000

/** A session of the project, read again as sessions change: undefined until read, null when it is not listed (gone, or not yet). */
export function useAgent(host: ModuleHost, projectId: string, id: string | undefined, everyMs: number): ModuleAgent | null | undefined {
  const [missing, setMissing] = useState(false)
  const since = useRef({ id, at: Date.now() })
  if (since.current.id !== id) since.current = { id, at: Date.now() }
  const { value } = usePolled<ModuleAgent | null | undefined>(
    id === undefined ? null : async () => (await readAgents(projectId, { ids: [id] }))[0] ?? null,
    undefined,
    // One just started may not be listed yet: asked again soon, for a while, until it is; sooner still when the page reads it that often anyway.
    missing ? Math.min(SOON_MS, everyMs) : everyMs,
    [projectId, id],
    'previous',
    sessionsAgain(projectId),
  )
  useEffect(() => setMissing(id !== undefined && value === null && Date.now() - since.current.at < SOON_FOR_MS), [id, value])
  return value
}

/** Every session a design's comments name: the ones they went to, and the ones that answered. */
export function commentSessions(comments: readonly Comment[]): string[] {
  return comments.flatMap(comment => [...(comment.sessions ?? []), ...comment.replies.flatMap(reply => (reply.by.session !== undefined ? [reply.by.session] : []))])
}
