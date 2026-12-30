import { COMPUTER, localStore, type Store } from '@openagt/local-data'

// What Cleanup did, kept in this computer's data: its last clean-up, for its Settings entry, and whether
// pnpm's store is still to be cleaned.

/** A clean-up. */
export interface CleanUp {
  /** When it began, ISO. */
  at: string
  /** The last session it could not clean, and why, in words. */
  error?: string
}

/** What the file holds. */
export interface History {
  /** The last clean-up, also one that deleted nothing. */
  last?: CleanUp
  /** `node_modules` were deleted, and pnpm's store still holds their files: it is cleaned once no session is at work. */
  pnpmDue?: true
}

const FILE = 'cleanup.json'

function parse(text: string | undefined): History {
  try {
    return (JSON.parse(text ?? '') as History | null) ?? {}
  } catch {
    return {}
  }
}

export async function readHistory(store: Store = localStore()): Promise<History> {
  return parse(await store.read(COMPUTER, FILE).catch(() => undefined))
}

/** Change what is kept, as it stands at that moment. */
export async function changeHistory(change: (history: History) => History, store: Store = localStore()): Promise<void> {
  await store.save(COMPUTER, async files => ({ [FILE]: `${JSON.stringify(change(parse(await files.read(FILE))), null, 2)}\n` }))
}
