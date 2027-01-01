import type { ActivityItem } from '@openagt/sessions/parts'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { ProjectionRead, WaitingItem } from '@openagt/ui/module'
import { ACTIVITY, NOTIFICATION_ICON, WAITING, activityKey, useNewItemNotifications } from './notify.js'

const made = vi.fn()
/** Each notification made, to click. */
let shown: { onclick: (() => void) | null; closed: boolean }[] = []
/** What a click opened in this tab. */
const openSession = vi.fn()

beforeEach(() => {
  made.mockReset()
  openSession.mockReset()
  shown = []
  class FakeNotification {
    static permission = 'granted'
    onclick: (() => void) | null = null
    constructor(title: string, opts?: NotificationOptions) {
      made(title, opts)
      shown.push(this)
    }
    closed = false
    close(): void {
      this.closed = true
    }
  }
  vi.stubGlobal('Notification', FakeNotification)
})
afterEach(() => vi.unstubAllGlobals())

/** A read that reached every project it names: the ordinary case. */
const read = <T,>(items: T[], whole: string[] = ['p']): ProjectionRead<T> => ({ items, whole })

/** A read that could not look anywhere: an empty list that means "could not look" (#1625). */
const unread = <T,>(): ProjectionRead<T> => ({ items: [], whole: [] })

describe('what waits on the person (#627)', () => {
  const item = (n: number, url: string, projectId = 'p'): WaitingItem => ({ projectId, projectName: projectId, kind: 'waiting', module: 'github', scope: 'project', id: url, words: 'Needs merge', title: `pr ${n}`, detail: `#${n}`, mark: 'pull-request', fix: { label: `Open PR #${n}`, href: url } })
  const awaiting = (questionId: string, question: string, session = 'r1'): WaitingItem => ({ projectId: 'p', projectName: 'p', kind: 'waiting', module: 'ask', scope: 'session', session, id: `${session}:${questionId}`, words: 'Needs answer', title: 'Auth', detail: question, mark: 'question' })

  const render = (enabled: boolean) =>
    renderHook(({ items }) => useNewItemNotifications(items, enabled, WAITING, openSession), {
      initialProps: { items: unread<WaitingItem>() },
    })

  test('quiet for the pull requests already open as the page opens, then told of one that comes later', () => {
    const { rerender } = render(true)
    rerender({ items: read([item(1, 'u1')]) })
    expect(made).not.toHaveBeenCalled()
    rerender({ items: read([item(1, 'u1'), item(2, 'u2')]) })
    expect(made).toHaveBeenCalledTimes(1)
    expect(made.mock.calls[0]![0]).toBe('Waiting on human · p')
    expect(made.mock.calls[0]![1]?.body).toBe('pr 2 — Needs merge: #2')
  })

  test('a session that comes to wait on a question is told with its question (#636)', () => {
    const { rerender } = render(true)
    rerender({ items: read([] as WaitingItem[]) })
    rerender({ items: read([awaiting('g1', 'Cache the auth store?')]) })
    expect(made).toHaveBeenCalledTimes(1)
    expect(made.mock.calls[0]![1]?.body).toContain('Cache the auth store?')
  })

  test('several at once are one notification, counted', () => {
    const { rerender } = render(true)
    rerender({ items: read([] as WaitingItem[]) })
    rerender({ items: read([item(1, 'u1'), item(2, 'u2')]) })
    expect(made.mock.calls.map(call => call[0])).toEqual(['2 items waiting on human'])
  })

  test('a notification closes once all it told of is over, also when it was answered elsewhere; never because a project could not be read', () => {
    const { rerender } = render(true)
    rerender({ items: read([] as WaitingItem[]) })
    rerender({ items: read([awaiting('g1', 'Cache the auth store?'), item(2, 'u2')]) })
    expect(shown.map(each => each.closed)).toEqual([false])
    rerender({ items: unread<WaitingItem>() })
    expect(shown.map(each => each.closed)).toEqual([false])
    rerender({ items: read([item(2, 'u2')]) })
    expect(shown.map(each => each.closed)).toEqual([false])
    rerender({ items: read([] as WaitingItem[]) })
    expect(shown.map(each => each.closed)).toEqual([true])
  })

  test('a notification carries OpenAgent’s mark in color, a PNG the dashboard serves', () => {
    const { rerender } = render(true)
    rerender({ items: read([item(1, 'https://h/1')]) })
    rerender({ items: read([item(1, 'https://h/1'), item(2, 'https://h/2')]) })
    expect(made.mock.calls[0]![1]?.icon).toBe(NOTIFICATION_ICON)
    expect(NOTIFICATION_ICON).toBe('/logo.png')
    expect(existsSync(join(import.meta.dirname, '..', '..', 'ui', 'dashboard', 'public', 'logo.png'))).toBe(true)
  })

  test('a question is told with its own tag, the same in every open tab, so the system shows it once', () => {
    const tab = () => {
      const { rerender } = render(true)
      rerender({ items: read([] as WaitingItem[]) })
      rerender({ items: read([awaiting('g1', 'Cache the auth store?')]) })
    }
    tab()
    tab()
    expect(made.mock.calls.map(call => call[1]?.tag)).toEqual(['p:ask:r1:g1', 'p:ask:r1:g1'])
  })

  test('a click on a question opens the session that asks it, in this tab; one on a pull request opens it on the git host', () => {
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { rerender } = render(true)
    rerender({ items: read([] as WaitingItem[]) })
    rerender({ items: read([awaiting('g1', 'Cache the auth store?')]) })
    shown[0]!.onclick!()
    expect(openSession.mock.calls).toEqual([['p', 'r1']])
    rerender({ items: read([awaiting('g1', 'Cache the auth store?'), item(2, 'https://github.com/o/r/pull/2')]) })
    shown[1]!.onclick!()
    expect(opened).toHaveBeenCalledWith('https://github.com/o/r/pull/2', '_blank', 'noopener')
    expect(openSession).toHaveBeenCalledTimes(1)
    opened.mockRestore()
  })

  test('switched off, nothing is told', () => {
    const { rerender } = render(false)
    rerender({ items: read([item(1, 'u1')]) })
    rerender({ items: read([item(1, 'u1'), item(2, 'u2')]) })
    expect(made).not.toHaveBeenCalled()
  })

  test('without the browser allowing them, nothing is told', () => {
    vi.stubGlobal('Notification', Object.assign(vi.fn(), { permission: 'default' }))
    const { rerender } = render(true)
    rerender({ items: read([item(1, 'u1')]) })
    rerender({ items: read([item(1, 'u1'), item(2, 'u2')]) })
    expect(Notification).not.toHaveBeenCalled()
  })

  test('a read that reached no project is not a baseline, so the backlog stays quiet (#1625)', () => {
    // What a page opened with no reach to GitHub reads: an empty list, as every read under it forgave its failure.
    const { rerender } = render(true)
    rerender({ items: unread<WaitingItem>() })
    rerender({ items: unread<WaitingItem>() })
    // GitHub answers at last. Both pull requests were open before this tab was; neither is news.
    rerender({ items: read([item(1, 'u1'), item(2, 'u2')]) })
    expect(made).not.toHaveBeenCalled()
    rerender({ items: read([item(1, 'u1'), item(2, 'u2'), item(3, 'u3')]) })
    expect(made).toHaveBeenCalledTimes(1)
    expect(made.mock.calls[0]![1]?.body).toContain('#3')
  })

  test('a project that cannot be read does not hold back a project that can (#1625)', () => {
    const other = (n: number): WaitingItem => item(n, `u${n}`, 'q')
    const { rerender } = render(true)
    // `p` answers from the start; `q`, a repo with no remote, say, never does.
    rerender({ items: read([item(1, 'u1')]) })
    rerender({ items: read([item(1, 'u1'), item(9, 'u9')]) })
    expect(made).toHaveBeenCalledTimes(1)
    // `q` answers for the first time: what it holds is a baseline, not news.
    rerender({ items: read([item(1, 'u1'), item(9, 'u9'), other(5)], ['p', 'q']) })
    expect(made).toHaveBeenCalledTimes(1)
  })

  test('switched on, what came while it was off is not told', () => {
    const { rerender } = renderHook(({ items, enabled }) => useNewItemNotifications(items, enabled, WAITING, openSession), {
      initialProps: { items: unread<WaitingItem>(), enabled: false },
    })
    rerender({ items: read([item(1, 'u1')]), enabled: false })
    rerender({ items: read([item(1, 'u1'), item(2, 'u2')]), enabled: false })
    rerender({ items: read([item(1, 'u1'), item(2, 'u2')]), enabled: true })
    expect(made).not.toHaveBeenCalled()
  })
})

describe('sessions that start or end (#627)', () => {
  const startedSession = (sessionId: string, title?: string): ActivityItem => ({ projectId: 'p', projectName: 'p', sessionId, kind: 'started', ...(title ? { title } : {}) })
  const finishedSession = (sessionId: string, title?: string): ActivityItem => ({ projectId: 'p', projectName: 'p', sessionId, kind: 'finished', ...(title ? { title } : {}) })

  const render = (enabled: boolean) => renderHook(({ items }) => useNewItemNotifications(items, enabled, ACTIVITY, openSession), { initialProps: { items: unread<ActivityItem>() } })

  test("an item's key is its kind, project and session, so a session's start and its end are two", () => {
    expect([activityKey(startedSession('r1')), activityKey(finishedSession('r1'))]).toEqual(['started:p:r1', 'finished:p:r1'])
  })

  test('quiet for the sessions there as the page opens, then told of a session that starts', () => {
    const { rerender } = render(true)
    rerender({ items: read([finishedSession('r1', 'seed')]) })
    expect(made).not.toHaveBeenCalled()
    rerender({ items: read([startedSession('r2', 'add cart'), finishedSession('r1', 'seed')]) })
    expect(made.mock.calls.map(call => [call[0], call[1]?.body])).toEqual([['Agent started · p', 'Started: add cart']])
    shown[0]!.onclick!()
    expect(openSession.mock.calls).toEqual([['p', 'r2']])
  })

  test('told again when the same session finishes', () => {
    const { rerender } = render(true)
    rerender({ items: read([] as ActivityItem[]) })
    rerender({ items: read([startedSession('r1', 'work')]) })
    rerender({ items: read([finishedSession('r1', 'work')]) })
    expect(made.mock.calls.map(call => call[0])).toEqual(['Agent started · p', 'Agent finished · p'])
  })

  test("each turn of a session is told as it starts and as it ends, by how it ended, and takes the place of the one before", () => {
    const { rerender } = render(true)
    rerender({ items: read([] as ActivityItem[]) })
    for (const status of ['done', 'waiting', 'failed'] as const) {
      rerender({ items: read([startedSession('r1', 'work')]) })
      rerender({ items: read([{ ...finishedSession('r1', 'work'), status }]) })
      // Read again with nothing new: told once.
      rerender({ items: read([{ ...finishedSession('r1', 'work'), status }]) })
    }
    expect(made.mock.calls.map(call => call[1]?.body)).toEqual(['Started: work', 'Finished: work', 'Started: work', 'Waiting: work', 'Started: work', 'Failed: work'])
    expect(made.mock.calls.at(-1)![0]).toBe('Agent failed · p')
    expect(shown.map(one => one.closed)).toEqual([true, true, true, true, true, false])
  })

  test('where the browser lets no page make a notification, as Chrome on Android, nothing breaks', () => {
    vi.stubGlobal('Notification', class {
      static permission = 'granted'
      constructor() {
        throw new TypeError("Failed to construct 'Notification': Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.")
      }
    })
    const { rerender } = render(true)
    rerender({ items: read([] as ActivityItem[]) })
    expect(() => rerender({ items: read([startedSession('r1', 'work')]) })).not.toThrow()
  })

  test('switched off, nothing is told', () => {
    const { rerender } = render(false)
    rerender({ items: read([startedSession('r1')]) })
    rerender({ items: read([startedSession('r1'), startedSession('r2')]) })
    expect(made).not.toHaveBeenCalled()
  })
})
