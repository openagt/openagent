import { useRef } from 'react'
import { usePolled } from '@openagt/ui/module'
import type { ProjectRemote } from '../../../src/in-dashboard/server.js'
import { projectSessions } from '../../parts/server.js'

/**
 * Where a project's sessions can publish their work. `null` until it is read, and for no project.
 * Read again every few seconds; the project's last answer stands while it is read again, and another
 * project's is never shown for it.
 */
export function useProjectRemote(projectId: string | null): ProjectRemote | null {
  const read = usePolled<ProjectRemote | null>(projectId ? () => projectSessions.remote(projectId, {}) : null, null, 15_000, [projectId])
  const last = useRef<{ projectId: string | null; remote: ProjectRemote | null }>({ projectId, remote: null })
  const known = read.state !== 'unknown'
  if (known) last.current = { projectId, remote: read.value }
  return known || last.current.projectId !== projectId ? read.value : last.current.remote
}
