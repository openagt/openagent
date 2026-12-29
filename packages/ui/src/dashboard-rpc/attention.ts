import { callerNow } from '@openagt/team'
import type { ProjectRef } from '@openagt/plugins'
import type { RunOptions } from '@openagt/sessions'
import type { AttentionRead } from '../app.js'
import { refreshLoginShellPath } from '../shell-path.js'
import { distributionApp, projectRefAt } from '../distribution-app.js'
import { SESSIONS_ID } from '../project-address.js'
import { resolveProjectPath, type DashboardContext } from './context.js'
import { keptRead } from '../dashboard/kept-reads.js'

// What needs the person (#2394, `ui.attention`), as the shell draws it in its own chrome: the
// onboarding card, the line above the message box, and the Settings gear for an update. The shell says none of it itself: each module on says its own.

/**
 * What every module on says needs the person: about this computer, and with a project, about it,
 * for the run options picked in its launcher. A project not known here is asked about as none.
 */
export function onAttention(_ctx: DashboardContext, projectId: string | null, options?: RunOptions): Promise<AttentionRead> {
  // A page's first read: the last answer stands in while a slow one is read (kept-reads.ts). Each person's own, on a machine shared by a team.
  return keptRead(`onAttention:${callerNow()?.login ?? ''}:${JSON.stringify([projectId, options ?? null])}`, () => readAttention(projectId, options))
}

async function readAttention(projectId: string | null, options?: RunOptions): Promise<AttentionRead> {
  let project: ProjectRef | undefined
  if (projectId !== null && projectId !== SESSIONS_ID) {
    const cwd = await resolveProjectPath(projectId)
    if (cwd) project = await projectRefAt(projectId, cwd)
  }
  const read = await (await distributionApp()).attention({ ...(project ? { project } : {}), ...(options !== undefined ? { options } : {}) })
  // Something to set up may be a program the person installed since OpenAgent started, or one only
  // their terminal's PATH has: the PATH is read again from their login shell, so the next read finds it.
  if (read.items.some(item => item.kind === 'setup')) void refreshLoginShellPath()
  return read
}
