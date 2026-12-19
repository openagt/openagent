import { join } from 'node:path'
import type { DataFiles } from '@openagt/store-filesystem'
import { closeTicket } from './close.js'
import { TICKETS_DIR, ticketClaimsName, ticketLockName } from './names.js'

// The `.lock.md` claim on a ticket: a ticket is worked or planned by one holder at a time, and the
// guard cannot be anyone's memory — the holder may be another process, long gone. So the claim is a
// file beside the ticket, `tickets/<STEM>.lock.md`, holding one line, `CLAIMED: <holder>`, where
// every reader already looks. Who claimed it is kept beside it, in `tickets/<STEM>.claims.md`, one
// holder per line: a released claim leaves no lock, and the next holder is told who came before.
//
// There is no timed release: a holder can legitimately keep a ticket for days, and a lock lifted
// under a live holder re-opens the exact double-work window it exists to close. The lock lifts
// when the ticket is closed with its siblings, when its holder releases it, or when a person
// releases it by hand.
//
// A pull request that closes the ticket may merge while someone holds it. The ticket then stays open,
// and a second line of the lock, `MERGED: <url>`, keeps that: lifting the lock closes the ticket.

/** The first line of a lock file: the claim, naming who holds the ticket. */
const LOCK_PREFIX = 'CLAIMED:'

/** The line of a lock file naming the pull request that closes the ticket, merged while it was held. */
const MERGED_PREFIX = 'MERGED:'

/** What a lock file holds: the claim line and nothing else. */
export function lockContent(holder: string): string {
  return `${LOCK_PREFIX} ${holder}\n`
}

/** The holder a lock file names, or `undefined` for content that is not a claim line. */
export function lockHolder(md: string): string | undefined {
  const line = md.trimStart()
  if (!line.startsWith(LOCK_PREFIX)) return undefined
  const holder = line.slice(LOCK_PREFIX.length).split('\n', 1)[0]!.trim()
  return holder || undefined
}

/** Where a ticket's lock sits in the project's data. */
function lockPath(dir: string, ticket: string): string {
  return join(dir, TICKETS_DIR, ticketLockName(ticket))
}

/**
 * The claim on a ticket in the project's data: `undefined` when it has no lock, else the holder the
 * lock names — `undefined` too when it names nobody readable, and the lock stands all the same:
 * its existence is the claim — and the pull request that merged meanwhile ({@link noteMerged}).
 */
export async function lockOn(dir: string, ticket: string, files: Pick<DataFiles, 'read'>): Promise<{ holder: string | undefined; merged?: string } | undefined> {
  const md = await files.read(lockPath(dir, ticket)).catch(() => undefined)
  if (md === undefined) return undefined
  const merged = md.split('\n').find(line => line.startsWith(MERGED_PREFIX))?.slice(MERGED_PREFIX.length).trim()
  return { holder: lockHolder(md), ...(merged ? { merged } : {}) }
}

/** Keep on a held ticket's lock that the pull request at `url`, which closes the ticket, merged: the ticket closes once the lock lifts. */
export async function noteMerged(dir: string, ticket: string, url: string, files: DataFiles): Promise<void> {
  const path = lockPath(dir, ticket)
  const [claim] = (await files.read(path)).trimStart().split('\n', 1)
  await files.write(path, `${claim}\n${MERGED_PREFIX} ${url}\n`)
}

/** What a claim did: the ticket is the holder's, with who claimed it before, newest first, each once; or whose it is. */
export type ClaimOutcome = { ok: true; earlier: string[] } | { ok: false; holder?: string }

/** Claim a ticket in the project's data: one lock, an existing one outranking the claim but the holder's own, which is claimed again. */
export async function applyClaim(dir: string, ticket: string, holder: string, files: DataFiles): Promise<ClaimOutcome> {
  const lock = await lockOn(dir, ticket, files)
  // A lock that names nobody readable is still a claim.
  if (lock && lock.holder !== holder) return { ok: false, ...(lock.holder === undefined ? {} : { holder: lock.holder }) }
  const claims = join(dir, TICKETS_DIR, ticketClaimsName(ticket))
  const before = (await files.read(claims).catch(() => '')).split('\n').filter(Boolean)
  const earlier = before.filter(other => other !== holder)
  await files.write(claims, [holder, ...earlier, ''].join('\n'))
  if (!lock) await files.write(lockPath(dir, ticket), lockContent(holder))
  return { ok: true, earlier }
}

/** What a release did: freed the ticket, closed it as its pull request had merged, found nothing to free, or found someone else's claim. */
export type ReleaseOutcome = 'released' | 'closed' | 'no-lock' | 'not-holder'

/**
 * The release applied to the project's data. With `heldBy`, the lock is freed only while it still
 * names that holder — a lock naming anyone else is someone's live claim and outranks the release;
 * without it, whoever holds the lock is released. A ticket whose pull request merged while it was
 * held closes now.
 */
export async function applyRelease(dir: string, ticket: string, heldBy: string | undefined, files: DataFiles): Promise<ReleaseOutcome> {
  const lock = await lockOn(dir, ticket, files)
  if (!lock) return 'no-lock'
  if (heldBy !== undefined && lock.holder !== heldBy) return 'not-holder'
  if (lock.merged !== undefined) {
    await closeTicket(dir, ticket, files, { pr: { url: lock.merged } })
    return 'closed'
  }
  await files.remove(lockPath(dir, ticket))
  return 'released'
}
