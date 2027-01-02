import { createContext, useCallback, useContext, useEffect, useRef, useState, type DependencyList } from 'react'
import { changesSoFar, isUnreachable } from './rpc.js'
import { pageBuild } from './build-watch.js'

// Every panel here reads the same way: ask OpenAgent, hold the answer, drop it on the
// floor if the component moved on. That was written out 12 times, and only the usage
// panel remembered to catch — so an OpenAgent restart made every other tick an unhandled
// rejection. These two hooks are that pattern, once.
//
// A read is never asked again while its answer is on its way: on a server with one core every
// question waits behind the others, and asking again only lengthens the line. The next read of a
// poll is set from when the last one answered, and a tab that is not shown reads nothing until it
// is shown again, when it reads at once.

/**
 * What a read shows when its deps change, until the new answer lands. By default, nothing: the
 * `initial` value, so one target's data is never shown as another's.
 *
 * - `'previous'`: the last answer, whatever it was for. For a read whose target barely matters
 *   to the eye (the git host page of a project), where blanking would only flicker.
 * - `{ remember: key }`: the last answer read under this key, marked loaded, or nothing when no
 *   answer was. For a page a person goes back and forth between (a session's facts): going back shows
 *   what was read last time at once, and the read is made again all the same, so it is replaced
 *   the moment the fresh answer lands. The key names the target, so no other target's answer is
 *   ever shown. Every read under one key is one read: the Overview's tile and card asking the
 *   same question wait for the same answer, and each answer reaches both.
 * - `{ remember: key, stored: true }`: also kept in this browser, for the next time the page is
 *   opened: it shows the last answer from its first frame, faded ({@link StaleReads}) when the
 *   fresh one is slow, until it lands, if it was read lately ({@link STORED_STANDS_MS}), by a page
 *   of the same build. For what a person opens the page to glance at (the Overview's cards).
 */
export type Keep = 'previous' | { remember: string; stored?: true }

/** The answers kept under their keys, for the page's life. Capped: the oldest goes first. */
const remembered = new Map<string, unknown>()
const REMEMBERED_MAX = 500

function remember(key: string, value: unknown): void {
  remembered.delete(key)
  remembered.set(key, value)
  if (remembered.size > REMEMBERED_MAX) remembered.delete(remembered.keys().next().value!)
}

/** Where a stored answer is kept in the browser. */
const STORED_PREFIX = 'openagent:read:'
/** An answer larger than this is not stored: the browser's room is small, and such a list is not a glance. */
const STORED_MAX = 100_000
/**
 * How long a stored answer stands for the next visit, from when it was last read: a page opened
 * later shows none, as one opened first. Home opened in the morning showed the sessions and waits of
 * three hours before, at full strength, as if they were how things stood, until the reads came in.
 */
export const STORED_STANDS_MS = 10 * 60_000
/** How often an answer that did not change is written again, so its time says it was read lately. */
const STORED_AGAIN_MS = 60_000
/** What was last written under each stored key, and when, so an answer that did not change is not written at each read. */
const written = new Map<string, { text: string; at: number }>()

function storage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

/**
 * The answer stored under `key` by an earlier visit, if it was read within {@link STORED_STANDS_MS}
 * by a page of this build: another's may have another shape, which this one's code cannot draw (#3466).
 */
export function storedAnswer(key: string): { value: unknown } | undefined {
  try {
    const text = storage()?.getItem(STORED_PREFIX + key)
    if (!text) return undefined
    const stored = JSON.parse(text) as { at?: unknown; build?: unknown; value?: unknown }
    return typeof stored.at === 'number' && Date.now() - stored.at < STORED_STANDS_MS && stored.build === pageBuild() ? { value: stored.value } : undefined
  } catch {
    return undefined
  }
}

/**
 * Lets go of the stored answers that no longer stand. One is stored for each session and ticket
 * opened: kept for good, they took in time all the room the browser gives, the unsent drafts' too.
 */
function dropOldStored(): void {
  try {
    const kept = storage()
    for (const name of Object.keys(kept ?? {})) {
      if (name.startsWith(STORED_PREFIX) && !storedAnswer(name.slice(STORED_PREFIX.length))) kept?.removeItem(name)
    }
  } catch {
    // A browser that keeps nothing has nothing to let go of.
  }
}
dropOldStored()

function store(key: string, value: unknown): void {
  try {
    const text = JSON.stringify(value)
    const now = Date.now()
    const last = written.get(key)
    if (text === undefined || (last?.text === text && now - last.at < STORED_AGAIN_MS)) return
    written.set(key, { text, at: now })
    const build = pageBuild()
    if (text.length > STORED_MAX) storage()?.removeItem(STORED_PREFIX + key)
    else storage()?.setItem(STORED_PREFIX + key, `{"at":${now},${build === undefined ? '' : `"build":"${build}",`}"value":${text}}`)
  } catch {
    // A full or refused storage only costs the next visit its first frame.
  }
}

/** What is remembered under a key, for the page's life: what a stream last brought, kept as a read's answer is. */
export function rememberedUnder<T>(key: string): T | undefined {
  return remembered.get(key) as T | undefined
}

/** Remember a value under a key, as a read's answer is: a stream's, for the next time its page is opened. */
export function rememberUnder(key: string, value: unknown): void {
  remember(key, value)
}

/** Forget the answer remembered under a key, for a target known to have changed since; with no key, every answer (for tests). */
export function forgetRemembered(key?: string): void {
  if (key === undefined) {
    remembered.clear()
    shared.clear()
    written.clear()
    answered.clear()
    return
  }
  remembered.delete(key)
  written.delete(key)
  try {
    storage()?.removeItem(STORED_PREFIX + key)
  } catch {
    // Nothing stored to forget.
  }
}

/**
 * Read an answer before the page that shows it is opened, and keep it under its key: the page
 * then shows it in its first frame. A page opened while the read is out waits for that one, and
 * one opened a moment after it answered takes its answer, as it takes one another part of the page
 * shows (`ANSWERED_STANDS_MS`): the read is made once. Nothing is read for a key that already
 * holds an answer, or whose read is out.
 */
export function readAhead<T>(key: string, load: () => Promise<T>): void {
  const line = lineFor(key)
  if (remembered.has(key) || line.out) return
  line.ahead = true
  void ask(line, load, key, false)
}

/**
 * One read's line: the reads asked of it in order, and who waits for their answers. A read is
 * asked only when none is out, unless it must start after something changed (`reload`); an
 * answer older than one already given is dropped. Shared by every hook reading under one key,
 * else a hook's own.
 */
interface ReadLine {
  asked: number
  given: number
  out?: { n: number; settled: Promise<void> }
  /** The last change it was read again for ({@link Again}): every read under its key is told of it, and it is read once. */
  changed?: number
  /** When the answer given came, and how many changes the page had made ({@link changesSoFar}) when it was asked. */
  answered?: { at: number; changes: number }
  /** Read ahead of the page that shows it ({@link readAhead}): its answer stands for the first part that opens on it a moment later. */
  ahead?: boolean
  /** Told when a read settles: with its answer, or with nothing when it failed or was dropped (`failed` for a failure no later answer covers). */
  waiting: Set<(answer?: { value: unknown }, failed?: boolean, unreached?: boolean) => void>
}

const shared = new Map<string, ReadLine>()
/** The keys answered since the page opened: a stored answer under one of them is no longer the only one. */
const answered = new Set<string>()

function lineFor(key: string | undefined): ReadLine {
  const own = (): ReadLine => ({ asked: 0, given: 0, waiting: new Set() })
  if (key === undefined) return own()
  let line = shared.get(key)
  if (!line) shared.set(key, (line = own()))
  return line
}

function ask(line: ReadLine, load: () => Promise<unknown>, key: string | undefined, again: boolean): Promise<void> {
  if (line.out && !again) return line.out.settled
  const n = ++line.asked
  const changes = changesSoFar()
  const tell = (answer?: { value: unknown }, failed = false, unreached = false): void => {
    for (const wait of [...line.waiting]) wait(answer, failed, unreached)
  }
  const settled = load().then(
    value => {
      if (n <= line.given) return tell()
      line.given = n
      line.answered = { at: Date.now(), changes }
      if (key !== undefined) {
        remember(key, value)
        answered.add(key)
      }
      tell({ value })
    },
    (err: unknown) => tell(undefined, n > line.given, isUnreachable(err)),
  )
  const out = {
    n,
    settled: settled.finally(() => {
      if (line.out === out) delete line.out
    }),
  }
  line.out = out
  return out.settled
}

/**
 * How long an answer under a key stands for a part that starts reading it while another part of
 * the page shows it, unless the page changed something since it was asked: the parts of a page
 * mount one after another as it loads (and as the modules come in), and each asked again what
 * another had just been answered. A part that opens with no other showing the read asks it anew.
 */
const ANSWERED_STANDS_MS = 2_000

/** Whether the answer `line` was given lately stands for a read that starts now beside the parts that show it (it is shown already: it is remembered under its key). */
function answeredLately(line: ReadLine): boolean {
  const answered = line.answered
  return answered !== undefined && Date.now() - answered.at < ANSWERED_STANDS_MS && answered.changes === changesSoFar()
}

/**
 * Where a read is told that what it shows changed, so it reads again at once rather than at its
 * next poll: `read` is called with a number per change, the same for every read told of that one
 * change, until the answer is called. Taken when the deps change, like `load`.
 */
export type Again = (read: (change: number) => void) => () => void

/**
 * What each poll does when the tab is shown again: read at once, once what the page streams has
 * opened again. The browser sends six requests to an address at a time, and a session's live stream
 * asked after a dozen reads waited behind them, then came in pieces after its deadline (#2472's
 * tab back in sight: the chat in view cut, and drawn again, 22 s on).
 */
const onShown = new Set<() => void>()
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    setTimeout(() => {
      if (document.visibilityState === 'visible') for (const read of [...onShown]) read()
    }, 0)
  })
}
const hidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden'

/** How long a read that never reached OpenAgent waits before it is asked again, at first; doubled each time after, up to {@link UNREACHED_MOST_MS}. */
const UNREACHED_FIRST_MS = 2000
const UNREACHED_MOST_MS = 30_000

/**
 * Set around a part of the page that fades while what it shows is only an answer stored from an
 * earlier visit (an Overview card): every read inside tells it, by its own id, whether it is.
 */
export const StaleReads = createContext<((reader: object, stale: boolean) => void) | null>(null)

/**
 * What is known of a read's answer: `unknown`, none yet (the value is the `initial`, never an
 * answer); `kept`, only one an earlier visit stored, which can be shown but never says something
 * is gone or not there; `fresh`, one read during this page's life.
 */
export type ReadState = 'unknown' | 'kept' | 'fresh'

/** A read as its caller sees it: the value, its state, whether its last ask failed, and two ways to ask now. */
export interface Polled<T> {
  value: T
  state: ReadState
  /** The last ask failed: the value shown is what was there before it. */
  failing: boolean
  /** Ask anew, even while a read is out: what it shows changed after that read was asked. */
  reload: () => Promise<void>
  /** Ask now, or wait for the read already out. */
  refresh: () => Promise<void>
}

/**
 * A rejected read keeps the last value rather than blanking it, which is what the usage
 * panel already did deliberately: an empty bar reads as "nothing used" rather than "no
 * answer". The next tick usually succeeds.
 */
function useAsyncValue<T>(
  load: (() => Promise<T>) | null,
  initial: T,
  everyMs: number | null,
  deps: DependencyList,
  keep?: Keep,
  again?: Again,
): Polled<T> {
  // A remembered answer is there from the very first frame, also on a page just mounted: the
  // effect below runs only after that frame is painted. One stored by an earlier visit stands in
  // when the page has none yet, and says it is stale.
  const keyOf = (): string | undefined => (load && typeof keep === 'object' ? keep.remember : undefined)
  const kept = (key: string | undefined): { value: T; state: 'kept' | 'fresh' } | undefined => {
    if (key === undefined) return undefined
    if (remembered.has(key)) return { value: remembered.get(key) as T, state: 'fresh' }
    if (typeof keep !== 'object' || !keep.stored || answered.has(key)) return undefined
    const stored = storedAnswer(key)
    return stored ? { value: stored.value as T, state: 'kept' } : undefined
  }
  const [first] = useState(() => kept(keyOf()))
  const [value, setValue] = useState<T>(() => (first ? first.value : initial))
  // Only a successful read makes the state fresh, so a caller that reads absence as a fact ("is
  // this session gone, or just not fetched yet?", #784) never mistakes an OpenAgent hiccup for an answer.
  const [state, setState] = useState<ReadState>(first?.state ?? 'unknown')
  const [failing, setFailing] = useState(false)
  // Captured once, like useState's own initial: it is also what a dep change resets to,
  // and callers pass literals like `[]` that would otherwise be a new value every render.
  const initialRef = useRef(initial)
  // A dep change and an unmount both retire the read line this hook waits on. `reload` reads the
  // same one, so an imperative refetch can't write back after either.
  const lineRef = useRef<{ line: ReadLine; key?: string; live: boolean }>({ line: lineFor(undefined), live: false })
  // The deps the state above was set for. The effect that switches it runs after the frame is
  // painted, so for one frame after a switch the state still holds the last target's answer:
  // the render below answers for the new deps itself in that frame.
  const shownFor = useRef<DependencyList>(deps)
  // A switch is a change of state of its own: else a frame whose state ends as it was (the new target's
  // answer the same as the last one's) would keep what the page drew before, though this hook now says another.
  const [, setSwitches] = useState(0)
  // Whether the deps changed since the first read: a read for new deps is asked anew, even under a
  // key whose read is out, since that one was asked before the change (a project just added).
  const readBefore = useRef(false)
  // The pace is no target: a change of it keeps what is shown and sets the next read by it.
  const every = useRef(everyMs)
  every.current = everyMs
  const repace = useRef<() => void>(() => {})

  useEffect(() => {
    // Nothing to read, nothing remembered shown: a remembered answer stands in only for a read
    // that is being made again.
    const key = keyOf()
    const stored = typeof keep === 'object' && keep.stored === true
    const line = lineFor(key)
    const current = { line, ...(key !== undefined ? { key } : {}), live: true }
    lineRef.current = current
    // A switch shows nothing rather than the last target's data, unless `keep` says otherwise.
    const shown = kept(key)
    if (shown) setValue(shown.value)
    else if (keep !== 'previous') setValue(initialRef.current)
    setState(shown?.state ?? 'unknown')
    setFailing(false)
    if (!sameDeps(shownFor.current, deps)) setSwitches(switches => switches + 1)
    shownFor.current = deps
    if (!load) return () => void (current.live = false)
    const anew = readBefore.current
    readBefore.current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = (): void => void ask(line, load, key, false)
    // The next read of a poll is set from the last answer, whoever asked for it; a tab not shown
    // sets none, and reads when it is shown again.
    const next = (): void => {
      clearTimeout(timer)
      const ms = every.current
      if (ms !== null && !hidden()) timer = setTimeout(() => void (hidden() || read()), ms)
    }
    repace.current = next
    // How long a read that never reached OpenAgent waits before it is asked again; none while it reaches it.
    let unreachedWait = 0
    const told = (answer?: { value: unknown }, failed?: boolean, unreached?: boolean): void => {
      if (!current.live) return
      if (answer) {
        if (stored && key !== undefined) store(key, answer.value)
        setValue(answer.value as T)
        setState('fresh')
        setFailing(false)
        unreachedWait = 0
      } else if (failed) setFailing(true)
      next()
      // A read with no poll that never reached OpenAgent (it restarted, the connection dropped) is
      // asked again until it does: else what waits on it waited for good, as an ended session's page on
      // its log, "Loading session…" until a reload. One OpenAgent answered with a refusal is not.
      if (failed && unreached && every.current === null) {
        unreachedWait = Math.min(unreachedWait * 2 || UNREACHED_FIRST_MS, UNREACHED_MOST_MS)
        const wait = unreachedWait
        const again = (): void => {
          timer = setTimeout(() => (hidden() ? again() : read()), wait)
        }
        again()
      }
    }
    // Another part of the page shows this read now: one that keeps it, and is told each new answer.
    const shownElsewhere = line.waiting.size > 0
    line.waiting.add(told)
    if (everyMs !== null) onShown.add(read)
    // Told what it shows changed: read again at once, once for every read under the key.
    const stopAgain = again?.(change => {
      if (line.changed === change || hidden()) return
      line.changed = change
      void ask(line, load, key, true)
    })
    // Answered under its key a moment ago, for a part that shows it still or ahead of this one: that answer stands, and the poll goes on from it.
    const ahead = line.ahead === true
    delete line.ahead
    if (!anew && key !== undefined && (shownElsewhere || ahead) && remembered.has(key) && !line.out && answeredLately(line)) next()
    else void ask(line, load, key, anew)
    return () => {
      current.live = false
      repace.current = () => {}
      clearTimeout(timer)
      line.waiting.delete(told)
      onShown.delete(read)
      stopAgain?.()
    }
    // The caller owns the dep list: `load` closes over exactly these, by contract.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  const paced = useRef(everyMs)
  useEffect(() => {
    if (paced.current === everyMs) return
    paced.current = everyMs
    repace.current()
  }, [everyMs])

  const askNow = (again: boolean): Promise<void> => {
    const { line, key, live } = lineRef.current
    if (!load || !live) return Promise.resolve()
    return ask(line, load, key, again)
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => askNow(true), deps)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const refresh = useCallback(() => askNow(false), deps)

  // Told to the part of the page around this read, which fades while it is stale.
  const fade = useContext(StaleReads)
  const reader = useRef({})
  const shownStale = state === 'kept' && sameDeps(shownFor.current, deps)
  useEffect(() => {
    if (!fade) return
    const id = reader.current
    fade(id, shownStale)
    return () => fade(id, false)
  }, [fade, shownStale])

  if (!sameDeps(shownFor.current, deps)) {
    const shown = kept(keyOf())
    if (shown) return { value: shown.value, state: shown.state, failing: false, reload, refresh }
    return { value: keep === 'previous' ? value : initialRef.current, state: 'unknown', failing: false, reload, refresh }
  }
  return { value, state, failing, reload, refresh }
}

/** Call `ask` whenever `trigger` changes after the first render: something the read follows moved (a turn ended, the pace quickened). */
export function useAskOn(trigger: unknown, ask: () => Promise<void>): void {
  const seen = useRef(trigger)
  useEffect(() => {
    if (Object.is(seen.current, trigger)) return
    seen.current = trigger
    void ask()
  }, [trigger, ask])
}

function sameDeps(a: DependencyList, b: DependencyList): boolean {
  return a.length === b.length && a.every((dep, i) => Object.is(dep, b[i]))
}

/**
 * Read once, again whenever `deps` change, and again when `again` tells of a change.
 *
 * Pass `null` for `load` when there is nothing to read yet (no project selected): the
 * value stays `initial` and no read is made. `load` must close over exactly `deps`.
 */
export function useLoaded<T>(
  load: (() => Promise<T>) | null,
  initial: T,
  deps: DependencyList,
  keep?: Keep,
  again?: Again,
): T {
  return useAsyncValue(load, initial, null, deps, keep, again).value
}

/**
 * Read now, again `everyMs` after each answer, and again whenever `deps` change. Polling stops on
 * unmount, and while the tab is not shown. `reload` reads immediately, for when a local action
 * means the next tick is too late to wait for, and settles once that read has answered.
 *
 * Pass `null` for `load` when there is nothing to read yet. `load` must close over
 * exactly `deps`. `state` is `unknown` until the first successful read, and again after a dep
 * change, for callers that must tell "not there" from "not read yet"; `kept` while the value is
 * only an answer stored by an earlier visit (`{ remember, stored: true }`).
 */
export function usePolled<T>(
  load: (() => Promise<T>) | null,
  initial: T,
  /** `null`: read once, and again as `deps` change, as `useLoaded` does. */
  everyMs: number | null,
  deps: DependencyList,
  keep?: Keep,
  again?: Again,
): Polled<T> {
  return useAsyncValue(load, initial, everyMs, deps, keep, again)
}
