import { useCallback, useSyncExternalStore } from 'react'
import type { SessionOptions } from '../../../src/session-options.js'
import type { PublishPick } from '../../../src/in-dashboard/publish-levels.js'

// What was picked under the launcher's box for the session about to start, over what its profile
// starts one with (#3072): that session's alone. Kept until it starts, for this page's life, so the
// picks go along as the launcher moves to another project, or to another page and back.

/** What the session about to start was picked. */
export interface LauncherPicks {
  /** The modules' options, as their controls wrote them. */
  options: SessionOptions
  /** How far its work goes when it finishes. */
  publish?: PublishPick
}

const NONE: LauncherPicks = { options: {} }

/** The picks, and the project whose launcher they were made in. */
let picked: { projectId: string; picks: LauncherPicks } | undefined
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The options as another project's session takes them: what names a branch or a skill of the project they were picked in stays behind. */
function inAnotherProject(options: SessionOptions): SessionOptions {
  const { github, 'git-branches': branches, skills, ...rest } = options
  const { prBase: _prBase, ...account } = github ?? {}
  const { base: _base, branch: _branch, ...repos } = branches ?? {}
  const { project: _project, ...installed } = skills ?? {}
  const kept = { github: account, 'git-branches': repos, skills: installed }
  return { ...rest, ...Object.fromEntries(Object.entries(kept).filter(([, slice]) => Object.keys(slice).length > 0)) }
}

/** The picks as another project's launcher last read them, the same object while they stay as they are. */
let moved: { from: typeof picked; projectId: string; picks: LauncherPicks } | undefined

/** The picks as the launcher of `projectId` has them. */
function picksIn(projectId: string): LauncherPicks {
  if (picked === undefined) return NONE
  if (picked.projectId === projectId) return picked.picks
  if (moved?.from !== picked || moved.projectId !== projectId) moved = { from: picked, projectId, picks: { ...picked.picks, options: inAnotherProject(picked.picks.options) } }
  return moved.picks
}

/** The picks of the launcher of `projectId`, and how they change: `null` once their session started. */
export function useLauncherPicks(projectId: string): [LauncherPicks, (change: Partial<LauncherPicks> | null) => void] {
  const picks = useSyncExternalStore(subscribe, () => picksIn(projectId))
  const change = useCallback(
    (next: Partial<LauncherPicks> | null) => {
      picked = next === null ? undefined : { projectId, picks: { ...picksIn(projectId), ...next } }
      for (const listener of listeners) listener()
    },
    [projectId],
  )
  return [picks, change]
}
