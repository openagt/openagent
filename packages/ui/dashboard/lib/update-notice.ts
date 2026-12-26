import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Attention } from '@openagt/hooks'
import { onOpenAgentUpdate, type OpenAgentUpdate } from '../rpc/update.js'
import { useOutdatedPage } from './build-watch.js'
import { moduleHost } from '../module/index.js'
import type { HostServices } from './host-services.js'
import { usePolled } from './use-async.js'
import { useAttention } from './use-attention.js'
import { UPDATES_SETTINGS } from '@openagt/hooks/ui'
import { useSettingsParts, type MountedModules } from './use-modules.js'

// An update of OpenAgent as the rail's Settings gear says it (Rom's pick D2):
// while one is out, a still blue dot, the one place it shows (no notice on the Overview); while
// OpenAgent starts again into it, its sessions paused, a blue badge with an up arrow; after, the dot
// until Settings › Updates is opened. The session's chat says nothing of it. "After" is this
// browser's: the commit (or version) it last saw in Settings › Updates is kept here, and one that
// runs since is an update not seen yet, whenever and however it came (an update pressed elsewhere,
// the machine updating automatically). A page that runs another build than OpenAgent serves
// (`build-watch.ts`) is one too, until it loads the new one.
// The gear is the one place for every update (his pick, 2026-12-10): a module's update of something
// on this computer (a coding agent's newer version, `app.attention`'s note that is an `update`) is its
// dot while it is out and its badge while it installs. Settings' Updates row (#2755) says more: the
// version that runs, then how many updates are out, or a check once everything is known to be up to
// date: OpenAgent by its last look, and what each module keeps up to date by its own word
// (`settings.section` in `updates`), read here, in the background, so opening Settings reads nothing.

/** How often the page asks while no update goes, and while one builds or starts again. */
const EVERY_MS = 15_000
const UPDATING_EVERY_MS = 2_000

/** How often the modules are asked again whether what they keep is up to date, besides when an update of theirs comes or goes. */
const MODULES_EVERY_MS = 10 * 60_000

/** Where this browser keeps the commit (or version) it last saw in Settings › Updates. */
const SEEN_KEY = 'openagent:update-seen'

/** The updates on this computer, as the page says them: OpenAgent's own, and the modules'. */
export interface UpdateNotice {
  /** OpenAgent is starting again into an update: the sessions are paused, and go on by themselves. */
  updating: boolean
  /** It was updated, and Settings › Updates was not opened since: to the commit (or version) `to` from `from`. */
  updated?: { from?: string; to?: string }
  /** An update is out and does not run yet: what the gear's hover says of it. */
  out?: string
  /** Settings › Updates was opened: what runs now is seen. */
  see: () => void
  /** The modules' updates of what is on this computer (a coding agent's newer version): each a note that is an `update`, its `fix` the Settings entry it is pressed in. */
  others: readonly Attention[]
  /** What OpenAgent runs, as a person names it: a release's version, a commit's short hash and its place under main: `e3ef5ac (main~3)`. */
  version?: string
  /** An update of OpenAgent does not run yet: out, being made ready, or failed to be. */
  behind?: true
  /** OpenAgent and everything the modules keep up to date are known to be at their newest. */
  upToDate?: true
}

export const UpdateNoticeContext = createContext<UpdateNotice>({ updating: false, see: () => {}, others: [] })

/** The mark an update shows: the badge while one installs, else the dot while one is out or not seen. */
export type UpdateMarkKind = 'updating' | 'updated'

/** The gear's mark, for every update. */
export function noticeMark(notice: UpdateNotice): UpdateMarkKind | undefined {
  if (notice.updating || notice.others.some(other => other.update?.updating)) return 'updating'
  if (notice.updated || notice.out !== undefined || notice.others.length > 0) return 'updated'
  return undefined
}

/** How many updates are out: OpenAgent's, one however many commits it is, and each of the modules'. */
export function updatesOut(notice: UpdateNotice): number {
  return (notice.behind ? 1 : 0) + notice.others.length
}

/** The update notice the page's shell provides. */
export function useUpdateNotice(): UpdateNotice {
  return useContext(UpdateNoticeContext)
}

const seenListeners = new Set<() => void>()

function readSeen(): string | null {
  try {
    return globalThis.localStorage?.getItem(SEEN_KEY) ?? null
  } catch {
    return null
  }
}

function writeSeen(commit: string): void {
  try {
    globalThis.localStorage?.setItem(SEEN_KEY, commit)
  } catch {
    // A browser that keeps nothing says no update.
  }
  for (const listener of seenListeners) listener()
}

function onSeen(listener: () => void): () => void {
  seenListeners.add(listener)
  // Another tab of this browser that opened Settings › Updates.
  const stored = (event: StorageEvent): void => {
    if (event.key === SEEN_KEY) listener()
  }
  addEventListener('storage', stored)
  return () => {
    seenListeners.delete(listener)
    removeEventListener('storage', stored)
  }
}

/** Whether each module with a part of Settings › Updates says what it keeps is up to date: not while one has not answered, nor before the modules are loaded. */
function useModulesUpToDate({ views, loaded }: Pick<MountedModules, 'views' | 'loaded'>, services: HostServices, others: readonly Attention[]): boolean {
  const parts = useSettingsParts({ views }, UPDATES_SETTINGS)
  const { value } = usePolled<boolean>(
    loaded ? async () => (await Promise.all(parts.map(part => part.upToDate(moduleHost({ ...services, package: part.package })).catch(() => false)))).every(Boolean) : null,
    false,
    MODULES_EVERY_MS,
    [loaded, parts, others.map(other => other.id).join('\n')],
  )
  return value
}

/**
 * Where an update of OpenAgent stands, for the shell to provide: `down`, OpenAgent does not answer;
 * `modules`, what the modules bring, asked with the shell's `services` whether theirs is up to date.
 * An update read building that OpenAgent then stops answering is starting again into it: the step
 * between, a few seconds long, may fall between two reads.
 */
export function useUpdateNoticeOf(down: boolean, modules: Pick<MountedModules, 'views' | 'loaded'>, services: HostServices): UpdateNotice {
  const [often, setOften] = useState(false)
  const { value: update } = usePolled<OpenAgentUpdate | null | undefined>(onOpenAgentUpdate, undefined, often ? UPDATING_EVERY_MS : EVERY_MS, [])
  const step = update?.state.step
  const going = step === 'building' || step === 'restarting'
  if (going !== often) setOften(going)
  const seen = useSyncExternalStore(onSeen, readSeen, () => null)
  const outdated = useOutdatedPage()
  const commit = update?.running
  // The first this browser sees is no update: it is what runs.
  useEffect(() => {
    if (commit !== undefined && seen === null) writeSeen(commit)
  }, [commit, seen])
  const see = useCallback(() => {
    if (commit !== undefined) writeSeen(commit)
  }, [commit])
  const updating = step === 'restarting' || (step === 'building' && down)
  // The modules' updates: the notes about this computer that are one.
  const attention = useAttention(null)
  const others = useMemo(() => (attention ?? []).filter(item => item.kind === 'note' && item.scope === 'computer' && item.update !== undefined), [attention])
  const unseen = !updating && commit !== undefined && seen !== null && seen !== commit
  const updatedUnder = !updating && !unseen && outdated
  const out = updating || !update ? undefined : outWords(update)
  const version = update ? `${shortId(update.running)}${update.name !== undefined ? ` (${update.name})` : ''}` : undefined
  const behind = update ? 'to' in update.state : false
  const modulesUpToDate = useModulesUpToDate(modules, services, others)
  const upToDate = step === 'current' && modulesUpToDate && others.length === 0
  return useMemo(
    () => ({
      updating,
      ...(unseen ? { updated: { from: seen, to: commit } } : updatedUnder ? { updated: {} } : {}),
      ...(out !== undefined ? { out } : {}),
      see,
      others,
      ...(version !== undefined ? { version } : {}),
      ...(behind ? { behind } : {}),
      ...(upToDate ? { upToDate } : {}),
    }),
    [updating, unseen, updatedUnder, seen, commit, out, see, others, version, behind, upToDate],
  )
}

/** A commit or a version as a person reads it: a hash's first 7, a version whole. */
export function shortId(id: string): string {
  return /^[0-9a-f]{8,}$/.test(id) ? id.slice(0, 7) : id
}

/** What the gear says of an update that is out and does not run yet; nothing while none is. */
export function outWords({ from, branch, state }: Pick<OpenAgentUpdate, 'from' | 'branch' | 'state'>): string | undefined {
  switch (state.step) {
    case 'available':
      return from === 'checkout' ? `${state.behind === 1 ? '1 update' : `${state.behind} updates`} of OpenAgent on ${branch ?? 'main'}` : `OpenAgent ${state.to} is out`
    case 'built':
      return `OpenAgent ${shortId(state.to)} runs from its next start`
    case 'failed':
      return state.to !== undefined ? `The ${from === 'checkout' ? 'build' : 'install'} of OpenAgent ${shortId(state.to)} failed` : undefined
    default:
      return undefined
  }
}

/** What the gear's hover says of OpenAgent's own update. */
export function openAgentWords(notice: UpdateNotice): string | undefined {
  if (notice.updating) return 'Updating OpenAgent'
  if (notice.out !== undefined) return notice.out
  if (notice.updated) return `OpenAgent updated${notice.updated.to !== undefined ? ` to ${shortId(notice.updated.to)}` : ''}`
  return undefined
}

/** What the gear says of every update, for a screen reader, and the Updates row's hover: OpenAgent's, then the modules'. */
export function noticeWords(notice: UpdateNotice): string | undefined {
  const said = [openAgentWords(notice), ...notice.others.map(other => other.words)].filter(words => words !== undefined)
  return said.length > 0 ? said.join(', ') : undefined
}

/** For tests: forget the commit this browser saw. */
export function forgetSeenUpdate(): void {
  try {
    globalThis.localStorage?.removeItem(SEEN_KEY)
  } catch {
    // Nothing kept.
  }
}
