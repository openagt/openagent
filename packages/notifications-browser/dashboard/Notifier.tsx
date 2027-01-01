import { readActivity, type ActivityItem } from '@openagt/sessions/parts'
import { useMemo } from 'react'
import { sessionsAgain, useModuleHost, usePolled, useProjectLabel, useWaiting, type ProjectionRead, type WaitingItem } from '@openagt/ui/module'
import { useKinds } from './kinds.js'
import { ACTIVITY, WAITING, useNewItemNotifications } from './notify.js'

/** Stable empty reads, so a read that is not there does not churn on every render. */
const NOTHING_WAITING: ProjectionRead<WaitingItem> = { items: [], whole: [] }
const NO_ACTIVITY: ProjectionRead<ActivityItem> = { items: [], whole: [] }

/**
 * The notifier, drawn over every page and showing nothing (`app.overlay`): a browser notification
 * for each new thing that waits on the person, from the shell's one read of them, and, when the
 * person asks for it, for each session that starts or ends, read every 15 seconds and as soon as a session
 * changes. A click opens what it is about.
 */
export function Notifier() {
  const host = useModuleHost()
  const kinds = useKinds(host)
  const waiting = useWaiting()
  // Only a fresh read: one stored by an earlier visit, taken as what was already there, would
  // announce everything that came while the page was closed.
  useNewItemNotifications(useLabelled(waiting.state === 'fresh' ? waiting.all : NOTHING_WAITING), kinds?.waiting === true, WAITING, host.openSession)
  // Read only while it is told of: nothing else here shows it.
  const activityOn = kinds?.activity === true
  const { value: activity } = usePolled<ProjectionRead<ActivityItem>>(activityOn ? () => readActivity() : null, NO_ACTIVITY, 15_000, [activityOn, host], undefined, sessionsAgain(undefined))
  useNewItemNotifications(useLabelled(activity), activityOn, ACTIVITY, host.openSession)
  return null
}

/** A read whose items name their projects as the dashboard shows them: the same object while neither changes. */
function useLabelled<T extends { projectId: string; projectName: string }>(read: ProjectionRead<T>): ProjectionRead<T> {
  const label = useProjectLabel()
  return useMemo(() => ({ ...read, items: read.items.map(item => ({ ...item, projectName: label(item.projectId, item.projectName) })) }), [read, label])
}
