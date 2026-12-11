import type { ModuleAgent, ModuleHost } from '@openagt/ui/module'
import type { DesignRead, DesignStatus } from '../../src/design.js'
import { designsClient } from './client.js'

// The designs of the Designs page: each project's, with the names of the sessions that made them;
// and the page's filters over them.

/** A design of one project's, as the page shows it. */
export interface ProjectDesign extends DesignRead {
  projectId: string
  projectName: string
}

/** The sessions a page names, by id: the name a list of runs gives each. */
export type SessionNames = Readonly<Record<string, string>>

/** A session's name, as a list of runs says it. */
export function sessionName(agent: Pick<ModuleAgent, 'title' | 'name' | 'ask'>): string {
  return agent.title ?? agent.name ?? agent.ask?.split('\n')[0]?.slice(0, 60) ?? 'Untitled session'
}

/** One project's designs, and the names of the sessions that made them; or why they could not be read. */
export async function projectDesigns(host: ModuleHost, project: { id: string; name: string }): Promise<{ designs: ProjectDesign[]; sessions: Record<string, string>; error?: string }> {
  let listed: DesignRead[]
  try {
    listed = await designsClient(host).list(project.id, {})
  } catch (err) {
    return { designs: [], sessions: {}, error: err instanceof Error ? err.message : String(err) }
  }
  const ids = [...new Set(listed.flatMap(design => (design.design?.session !== undefined ? [design.design.session] : [])))]
  const agents = ids.length === 0 ? [] : await host.agents(project.id, { ids }).catch((): ModuleAgent[] => [])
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
