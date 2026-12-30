import { COMPUTER, localStore, type Store } from '@openagt/local-data'

// What Cleanup did, kept in this computer's data: its last clean-ups, for its Settings entry, and what to tell a
// session that goes on in a folder it cleaned.

/** What was deleted of a session: the folders in its folder that can be rebuilt, or its whole folder. */
export type What = 'rebuildable' | 'whole'

/** One session's folder a clean-up deleted from. */
export interface CleanedSession {
  id: string
  /** The project it is in; none for a session with no project. */
  projectId?: string
  /** What lists call it; none for a folder whose session OpenAgent has no record of. */
  name?: string
  what: What
  /** The disk space what was deleted took. */
  bytes: number
}

/** A session's folder something of could not be deleted, and why. */
export interface FailedSession {
  id: string
  error: string
}

/** One clean-up. */
export interface CleanUp {
  /** When it began, ISO. */
  at: string
  sessions: CleanedSession[]
  failed: FailedSession[]
}

/** What the file holds. */
export interface History {
  /** When the last clean-up began, ISO, also one that deleted nothing. */
  looked?: string
  /** `node_modules` were deleted, and pnpm's store still holds their files: it is cleaned once no session is at work. */
  pnpmDue?: true
  /** The clean-ups that deleted something, or could not, the newest first, at most {@link KEPT}. */
  cleanUps: CleanUp[]
  /** What was deleted of each session since it last worked, by its id: told to its agent when it goes on. */
  untold: Record<string, { at: string; what: What }>
}

const FILE = 'cleanup.json'

/** How many clean-ups are kept. */
const KEPT = 10

const EMPTY: History = { cleanUps: [], untold: {} }

function parse(text: string | undefined): History {
  try {
    const read = JSON.parse(text ?? '') as Partial<History> | null
    return { ...EMPTY, ...read, cleanUps: Array.isArray(read?.cleanUps) ? read.cleanUps : [], untold: read?.untold ?? {} }
  } catch {
    return EMPTY
  }
}

export async function readHistory(store: Store = localStore()): Promise<History> {
  return parse(await store.read(COMPUTER, FILE).catch(() => undefined))
}

/** Change what is kept, as it stands at that moment: a session's process and the dashboard's both write it. */
export async function changeHistory(change: (history: History) => History, store: Store = localStore()): Promise<void> {
  await store.save(COMPUTER, async files => {
    const next = change(parse(await files.read(FILE)))
    return { [FILE]: `${JSON.stringify({ ...next, cleanUps: next.cleanUps.slice(0, KEPT) }, null, 2)}\n` }
  })
}

const day = (iso: string): string => iso.slice(0, 10)

/** What the agent of the session `id` is told as it goes on, once: that what it installed, built or left there is gone. None when nothing was deleted since it last worked. */
export async function tellOnce(id: string, store: Store = localStore()): Promise<string | undefined> {
  const gone = (await readHistory(store)).untold[id]
  if (gone === undefined) return undefined
  await changeHistory(({ untold: { [id]: _, ...untold }, ...history }) => ({ ...history, untold }), store)
  return gone.what === 'rebuildable'
    ? `To free disk space, OpenAgent deleted node_modules and build folders from this session's folder on ${day(gone.at)}, as it had not been used for a while. Install and build again before you need them.`
    : `To free disk space, OpenAgent deleted this session's whole folder on ${day(gone.at)}, as it had not been used for a while. It was made anew: work that was not pushed may be gone, and what was pushed is on its branch at origin.`
}
