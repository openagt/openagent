import { errorMessage } from '@openagt/git'

/**
 * The inbox: every comment a look finds is a row here before anything is decided of it, and leaves it in two ways only: a
 * session has it and it has its 👀, or it is for no agent, and why (#3044). What became of a comment is so what its row
 * says, never worked out again from times and from which session ran when: a comment that fell between such rules was in no
 * list, and nobody knew of it (#2562, #2758, #2770, #2877, #2909, #3033, #3037).
 *
 * A row that is neither is tried again at the next looks. Open after {@link LATE_MS}, it is missed: a bug, said in the log
 * once, and `late` on its row until it leaves. It is never handed over late in silence (#3040, Rom: "I'd rather have it
 * loudly fail instead of a silent recover"). Two waits are none: for a session the scheduler was told to start or wake, as after a
 * while the comment's writer is told why nobody has started (`unanswered.ts`); and of a pushed commit, for when
 * its ended session may go on by itself (#3484). A commit is a row as a comment is, and needs no 👀: GitHub has none on one.
 *
 * Kept by each check with what else it knows: a project's (`replies.ts`), and that of each agent account on the other
 * repositories (`unheard.ts`).
 */

/** How long a comment may be in the inbox before it is missed. */
export const LATE_MS = 60_000

/** How long an open row makes each look read again, changed or not: then it is tried as threads are read anyway. */
const EAGER_MS = 2 * 60_000

/** How long a row is kept once it left, and how old a comment never seen may be to come in, before the last look: a day, so that one GitHub lists late still does. */
export const KEPT_MS = 24 * 60 * 60_000

/** A refused 👀 is put again at each of the next looks, this many, then after this long more each time, up to five minutes. */
const EYES_AT_ONCE = 4
const EYES_WAIT_MS = 15_000
const EYES_WAIT_MOST_MS = 5 * 60_000

/** What GitHub answers of words that are gone: no 👀 can be put on them any more. */
export const GONE = /Could not resolve to a node/i

/** What begins the key of a row that is no comment: a place that could not be read. */
const UNREAD = 'unread '

/** A comment as it comes in: GitHub's id, where and when it was written, or last edited, and by whom. */
export interface Word {
  id: string
  at: string
  url?: string
  by?: string
  /** The thread's address. */
  on: string
}

/** A comment and what became of it. A comment that calls two agents is two: each is to have it. */
export interface Row extends Word {
  key: string
  /** When it came in. */
  came: number
  /** The session that has it. */
  session?: string
  /** Why it is for no agent. */
  none?: string
  /** It was there at the first look, which judged it with no inbox. */
  past?: true
  /** It has its 👀. */
  eyes?: true
  /** GitHub refused its 👀: as which account it is put (none: the account sessions use), how often it was, and when it is again. */
  refused?: { as?: string; tries: number; next: number }
  /** Why it is still here. */
  why?: string
  /** It waits for what is not the check's to do: a session the scheduler starts or wakes. */
  waits?: true
  /** The session it waits for: it stays that one's, whatever is read of the thread meanwhile, or two would get it. */
  to?: string
  /** It was missed, and the log says so. */
  late?: true
  /** Its writer was told that no agent started yet: the notice's address. */
  said?: string
  /** GitHub refused that notice: when it is posted again. */
  sayAt?: number
}

/** An inbox as it is kept: `floor`, the time every comment up to which was judged, its row gone or not. */
export interface KeptInbox {
  floor: number
  rows: Row[]
}

/** Whether nothing is left to do for a row. */
const left = (row: Row): boolean => row.past === true || row.none !== undefined || (row.session !== undefined && row.eyes === true)

export class Inbox {
  readonly floor: number
  private readonly rows: Map<string, Row>

  constructor(kept: KeptInbox) {
    this.floor = kept.floor
    this.rows = new Map(kept.rows.map(row => [row.key, { ...row }]))
  }

  /** What was kept, when it is an inbox. */
  static read(value: unknown): KeptInbox | undefined {
    const kept = value as Partial<KeptInbox> | null | undefined
    return typeof kept?.floor === 'number' && Array.isArray(kept.rows) ? { floor: kept.floor, rows: kept.rows } : undefined
  }

  /** A comment found: a row of its own when it has none and is no older than what was judged, or `anyway`. */
  add(key: string, word: Word, now: number, anyway = false): void {
    if (this.rows.has(key) || (!anyway && Date.parse(word.at) <= this.floor)) return
    this.rows.set(key, { key, id: word.id, at: word.at, ...(word.url !== undefined ? { url: word.url } : {}), ...(word.by !== undefined ? { by: word.by } : {}), on: word.on, came: now })
  }

  /**
   * What a comment is to who may get it: `due`, some session was to have it and has not, so whichever hears the thread now is to;
   * `open`, no session has it, one left to no agent too, as an agent may take part there later; `settled`, nothing is to be done.
   * None for one that is not here.
   */
  state(key: string): 'due' | 'open' | 'settled' | undefined {
    const row = this.rows.get(key)
    if (row === undefined) return undefined
    if (row.past || row.session !== undefined) return 'settled'
    return row.none === undefined && row.why !== undefined ? 'due' : 'open'
  }

  /** The rows still to be settled. */
  unsettled(): Row[] {
    return [...this.rows.values()].filter(row => !left(row))
  }

  /** The session `session` has the comments of `keys`: those of them that are no row are answered. */
  give(keys: readonly string[], session: string): string[] {
    return keys.filter(key => {
      const row = this.rows.get(key)
      if (row === undefined) return true
      row.session = session
      delete row.none
      delete row.why
      delete row.waits
      delete row.to
      return false
    })
  }

  /** A comment is for no agent, and why: said in the log once for each reason. */
  leave(key: string, why: string, log: (line: string) => void): void {
    const row = this.rows.get(key)
    if (row === undefined || row.none === why) return
    log(`[github-auto-reply] ${row.url ?? row.on} by @${row.by ?? 'someone'} reaches no agent: ${why}`)
    row.none = why
    delete row.why
    delete row.waits
    delete row.to
    delete row.late
  }

  /** A comment is still here, and why. */
  hold(key: string, why: string): void {
    const row = this.rows.get(key)
    if (row === undefined) return
    row.why = why
    delete row.none
    delete row.waits
    delete row.to
  }

  /** A comment waits for what is not the check's to do, and why: for the session `to`, when it is one there is. */
  wait(key: string, why: string, to?: string): void {
    this.hold(key, why)
    const row = this.rows.get(key)
    if (row === undefined) return
    row.waits = true
    if (to !== undefined) row.to = to
  }

  /** The session a comment waits for. */
  waitsFor(key: string): string | undefined {
    return this.rows.get(key)?.to
  }

  /** Of the comments of `keys`, all when not said, those with their 👀 that have waited `after` ms for a session, their writer told nothing of it yet. */
  overdue(now: number, after: number, keys?: readonly string[]): Row[] {
    return [...this.rows.values()].filter(row => row.waits && row.eyes && row.session === undefined && row.said === undefined && now >= (row.sayAt ?? row.came + after) && (keys === undefined || keys.includes(row.key)))
  }

  /** The notice about what waits on the thread `on`, when its writers were told. */
  saidOn(on: string): string | undefined {
    return [...this.rows.values()].find(row => row.on === on && row.waits && row.said !== undefined)?.said
  }

  /** The writers of the comments of `keys` were told that no agent started, in the notice at `url`; none: GitHub refused it, and it is posted again at `again`. */
  say(keys: readonly string[], told: { url: string } | { again: number }): void {
    for (const key of keys) {
      const row = this.rows.get(key)
      if (row === undefined) continue
      if ('url' in told) row.said = told.url
      else row.sayAt = told.again
    }
  }

  /** A comment of the last day the first look found and gave nobody: one GitHub shows after it, though written before, is new. */
  pass(key: string, word: Word, now: number): void {
    this.add(key, word, now)
    const row = this.rows.get(key)
    if (row !== undefined) row.past = true
  }

  /** What could not be read now, a thread or a repository's list of what changed, by its address, each a row until it is: what is written there is not known. */
  unread(places: readonly { on: string; why: string }[], now: number): void {
    for (const key of this.rows.keys()) if (key.startsWith(UNREAD) && !places.some(({ on }) => key === `${UNREAD}${on}`)) this.rows.delete(key)
    for (const { on, why } of places) {
      this.add(`${UNREAD}${on}`, { id: on, at: new Date(now).toISOString(), url: on, on }, now, true)
      this.hold(`${UNREAD}${on}`, why)
    }
  }

  /** Forget a comment that is no more as it was: deleted, or edited since, which is a row of its own. */
  drop(key: string): void {
    this.rows.delete(key)
  }

  /** Put 👀 on the words `ids` as `as` with `put`: what GitHub refuses is put again later, each on its own, as one that is gone holds no other. Words with theirs, such as a comment edited since, get no second one. */
  async see(all: readonly string[], as: string | undefined, put: (ids: string[], as: string | undefined) => Promise<unknown>, now: number, log: (line: string) => void): Promise<void> {
    const had = new Set([...this.rows.values()].filter(row => row.eyes).map(row => row.id))
    this.eyed(all.filter(id => had.has(id)))
    const ids = all.filter(id => !had.has(id))
    if (ids.length === 0) return
    const its = [...this.rows.values()].filter(row => ids.includes(row.id))
    try {
      await put([...ids], as)
      this.eyed(ids)
    } catch (err) {
      const why = errorMessage(err)
      if (ids.length === 1 && GONE.test(why)) return this.eyed(ids)
      log(`[github-auto-reply] no 👀 could be put on ${ids.join(', ')}${as !== undefined ? ` as @${as}` : ''}: ${why}`)
      for (const row of its) {
        const tries = (row.refused?.tries ?? 0) + 1
        row.refused = { ...(as !== undefined ? { as } : {}), tries, next: now + Math.min(Math.max(tries - EYES_AT_ONCE, 0) * EYES_WAIT_MS, EYES_WAIT_MOST_MS) }
      }
    }
  }

  /** The words `ids` have their 👀. */
  eyed(ids: readonly string[]): void {
    for (const row of this.rows.values()) {
      if (!ids.includes(row.id)) continue
      row.eyes = true
      delete row.refused
    }
  }

  /** Put again the 👀 GitHub refused that are due. */
  async seeAgain(put: (ids: string[], as: string | undefined) => Promise<unknown>, now: number, log: (line: string) => void): Promise<void> {
    const due = new Map([...this.rows.values()].filter(row => row.refused !== undefined && row.refused.next <= now).map(row => [row.id, row.refused!.as]))
    for (const [id, as] of due) await this.see([id], as, put, now, log)
  }

  /** Whether a comment no session has, that should have one, came in so lately that the next look tries it, changed or not. */
  eager(now: number): boolean {
    return this.unsettled().some(row => row.session === undefined && row.why !== undefined && !row.waits && now - row.came < EAGER_MS)
  }

  /** The inbox as the next look finds it: what is late is said in the log, once, and what left it a day ago is gone. */
  kept(now: number, log: (line: string) => void): KeptInbox {
    const floor = Math.max(this.floor, now - KEPT_MS)
    const rows = [...this.rows.values()].filter(row => !left(row) || Date.parse(row.at) > floor)
    for (const row of rows) {
      if (left(row) || row.waits) delete row.late
      else if (!row.late && now - row.came >= LATE_MS) {
        const why = row.session !== undefined ? `Session ${row.session} has it, but GitHub refused its 👀` : (row.why ?? 'Nothing was decided of it')
        log(`[github-auto-reply] MISSED: ${row.url ?? row.on} by @${row.by ?? 'someone'}: ${why}`)
        row.late = true
      }
    }
    return { floor, rows }
  }
}
