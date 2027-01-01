import type { ActivityItem } from '@openagt/sessions/parts'
import { useEffect, useRef } from 'react'
import { waitingKey, type ProjectionRead, type WaitingItem } from '@openagt/ui/module'
import { SeenTracker } from './seen.js'

// Browser notifications for the two feeds (#627): what waits on the person, which the shell reads
// for every part that shows it, and the sessions that start or end. One engine: what differs per feed
// is wording and where a click goes, which is what a spec is.
//
// Two guards keep it quiet: it never fires unless its kind is on AND the browser allows it, and a
// project's backlog is absorbed as a baseline the first time that project is read whole: the person
// only hears of what happens while they are watching, never of what was already there.
//
// The baseline used to be a count: the first two observations, whatever they held (#1625). A page
// opened while OpenAgent could not reach the git host spent both of them on empty lists, and the
// first fetch that did reach the git host announced every already-open pull request as new.

/** The per-feed half: identity plus wording and click target. */
export interface NotificationSpec<T> {
  keyOf: (item: T) => string
  title: (first: T, count: number) => string
  /** How one item reads in the notification body. */
  label: (item: T) => string
  /** Where a click goes: an external URL, opened in a new tab, else the session it is about, opened in this one; `undefined` only brings this tab forward. */
  opens: (first: T) => { url: string } | { projectId: string; sessionId: string } | undefined
  /** An item gone from the feed is over: its notification, if it is still there, closes. A feed of what happened, which only drops its oldest, has none. */
  closes?: true
  /** The key of what an item takes the place of: that is told again when it comes back, and its notification closes. */
  ends?: (item: T) => string
}

/** Open a session of this dashboard in this tab. */
type OpenAgent = (projectId: string, sessionId: string) => void

/**
 * OpenAgent's mark in color (#2792), which the dashboard serves from `@openagt/ui`: a PNG, the
 * website's `logo.svg` drawn once at 192px, because browsers don't all draw an SVG as a
 * notification's icon. Without one, the system shows the browser's own icon or none.
 */
export const NOTIFICATION_ICON = '/logo.png'

function fire<T>(items: T[], spec: NotificationSpec<T>, openSession: OpenAgent): Notification | undefined {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return undefined
  const first = items[0]
  if (!first) return undefined
  // Every open tab of the dashboard fires its own: one tag per item, so the system shows one.
  let notification: Notification
  try {
    notification = new Notification(spec.title(first, items.length), { body: items.map(spec.label).join('\n'), tag: spec.keyOf(first), icon: NOTIFICATION_ICON })
  } catch {
    // Chrome on Android has notifications, and lets no page make one.
    return undefined
  }
  notification.onclick = () => {
    const opens = spec.opens(first)
    if (opens && 'url' in opens) window.open(opens.url, '_blank', 'noopener')
    else {
      window.focus()
      if (opens) openSession(opens.projectId, opens.sessionId)
    }
    notification.close()
  }
  return notification
}

/**
 * Fire a browser notification when a new item appears in a watched feed. `enabled` is the kind's
 * switch; the browser's permission is the remaining gate (checked in {@link fire}). Harmless where
 * notifications are unsupported.
 */
export function useNewItemNotifications<T extends { projectId: string }>(read: ProjectionRead<T>, enabled: boolean, spec: NotificationSpec<T>, openSession: OpenAgent): void {
  // A click comes long after the render that fired: it opens the session as the page navigates by then.
  const open = useRef(openSession)
  open.current = openSession
  const tracker = useRef<SeenTracker<T> | undefined>(undefined)
  tracker.current ??= new SeenTracker<T>(spec.keyOf, item => item.projectId, spec.ends)
  const lastRead = useRef<ProjectionRead<T> | undefined>(undefined)
  // The notifications this tab made of what is not over yet, each with the items it told of.
  const told = useRef<{ notification: Notification; items: T[] }[]>([])

  useEffect(() => {
    // A switch flipped re-runs this effect with the SAME feed, and observing it again would be
    // busywork: every item is already in the baseline. Only a genuine fetch is worth folding in.
    if (read === lastRead.current) return
    lastRead.current = read
    // Observed whether or not the kind is on, which is what keeps switching it on from replaying the
    // backlog: what happened while it was off is still "already there".
    const fresh = tracker.current!.observe(read.items, read.whole)
    if (spec.closes || spec.ends) {
      // Answered here, on another device or by the agent: what the notification asks for is done. Only
      // a project read whole says so, else the item may just not have been read.
      const there = new Set(read.items.map(spec.keyOf))
      const ended = new Set(read.items.map(item => spec.ends?.(item)))
      const over = (item: T) => ended.has(spec.keyOf(item)) || (spec.closes === true && !there.has(spec.keyOf(item)) && read.whole.includes(item.projectId))
      told.current = told.current.flatMap(one => {
        const items = one.items.filter(item => !over(item))
        if (items.length === 0) one.notification.close()
        return items.length === 0 ? [] : [{ ...one, items }]
      })
    }
    if (!enabled || fresh.length === 0) return
    const notification = fire(fresh, spec, (projectId, sessionId) => open.current(projectId, sessionId))
    if (notification && (spec.closes || spec.ends)) told.current.push({ notification, items: fresh })
    // The spec is a module const (stable identity), so the feed and the switch are the deps.
  }, [read, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** What waits on the person: a question to answer, a pull request to review, work left. */
export const WAITING: NotificationSpec<WaitingItem> = {
  keyOf: waitingKey,
  closes: true,
  title: (first, count) => (count === 1 ? `Waiting on human · ${first.projectName}` : `${count} items waiting on human`),
  // Each by what it is about, as the list's rows: the session's name, what it needs, and what that adds (the question, the request's number, the work left).
  label: item => `${item.title ?? item.projectName} — ${item.detail !== undefined ? `${item.words}: ${item.detail}` : item.words}`,
  // An item about a session opens the session here; one about no session, the page that fixes it (a request OpenAgent's account opened with no session, on the git host).
  opens: first => (first.session !== undefined ? { projectId: first.projectId, sessionId: first.session } : first.fix !== undefined && 'href' in first.fix ? { url: first.fix.href } : undefined),
}

/**
 * The stable identity of an activity item: its kind, project and session. The kind is part of the key
 * so a session's `started` and `finished` are two announcements, each made once until the other comes.
 */
export function activityKey(item: Pick<ActivityItem, 'kind' | 'projectId' | 'sessionId'>): string {
  return `${item.kind}:${item.projectId}:${item.sessionId}`
}

/** How a session ended, in a word: one that failed, was stopped or waits is not said to have finished. */
const ENDED: Partial<Record<NonNullable<ActivityItem['status']>, string>> = { failed: 'Failed', stopped: 'Stopped', waiting: 'Waiting' }
const activityWord = ({ kind, status }: ActivityItem): string => (kind === 'started' ? 'Started' : ((status && ENDED[status]) ?? 'Finished'))

/** A session that started or ended. */
export const ACTIVITY: NotificationSpec<ActivityItem> = {
  keyOf: activityKey,
  ends: item => activityKey({ ...item, kind: item.kind === 'started' ? 'finished' : 'started' }),
  title: (first, count) => (count === 1 ? `Agent ${activityWord(first).toLowerCase()} · ${first.projectName}` : `${count} agent updates`),
  label: item => `${activityWord(item)}: ${item.title ?? 'a session'}`,
  opens: first => ({ projectId: first.projectId, sessionId: first.sessionId }),
}
