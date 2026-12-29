import { isRunId } from '@openagt/sessions'
import type { DashboardContext } from './context.js'
import { detectEditors, type EditorInfo } from '../dashboard/open-in-app.js'
import type { Preferences } from '../registry.js'

// The user-preferences surface behind the new dashboard (#410): the driver and model the Start
// form uses, and the rest of Settings. Persisted daemon-side in the same `openagent.json` as the
// project list, so they survive restarts with no localStorage. The store is wired into the
// dashboard context, which the one host always wires in full (D3) — there is no second host left
// to degrade for.

/** The outcome of a {@link savePreferences} write. */
export type SavePreferencesResult = { ok: true } | { ok: false; error: string }

/** The user's stored dashboard preferences, or `{}` when the read fails. */
export async function onPreferences(ctx: DashboardContext): Promise<Preferences> {
  return ctx.preferences.read().catch(() => ({}))
}

/** Persist the dashboard preferences (sanitized in the store). */
export async function savePreferences(ctx: DashboardContext, preferences: Preferences): Promise<SavePreferencesResult> {
  // A failed write returns the advertised typed error rather than rejecting the RPC, so the
  // client renders it instead of losing the save to an exception it cannot read.
  try {
    await ctx.preferences.save(preferences)
    return { ok: true }
  } catch {
    return { ok: false, error: 'failed to save preferences' }
  }
}

/** The outcome of a patch write (#1148): the stored result, so the caller can adopt it. */
export type PatchPreferencesResult<T> = { ok: true; preferences: T } | { ok: false; error: string }

/**
 * Merge the keys the caller changed into the stored preferences (#1148), and hand back what is
 * now stored. The write half of the fix for a stale tab reverting settings it never touched:
 * {@link savePreferences} replaces the whole block, so a client's snapshot overwrote whatever
 * anyone else had changed since it loaded. Returning the merged result also lets the caller
 * adopt the truth it just wrote against, so a tab converges instead of staying stale.
 */
export async function patchPreferences(ctx: DashboardContext, patch: Preferences): Promise<PatchPreferencesResult<Preferences>> {
  // Typed error rather than a rejection, like `savePreferences` — one shape for every failure.
  try {
    return { ok: true, preferences: await ctx.preferences.patch(patch) }
  } catch {
    return { ok: false, error: 'failed to save preferences' }
  }
}

/** Pin a session, or take its pin off, among the ones the caller has stored; answers as {@link patchPreferences} does. */
export async function pinSession(ctx: DashboardContext, agentId: string, pinned: boolean): Promise<PatchPreferencesResult<Preferences>> {
  if (typeof agentId !== 'string' || !isRunId(agentId)) return { ok: false, error: 'unknown session' }
  try {
    return { ok: true, preferences: await ctx.preferences.pin(agentId, pinned === true) }
  } catch {
    return { ok: false, error: 'failed to save preferences' }
  }
}

/** Take a deleted session's pin off, whoever pinned it. */
export async function unpinDeleted(ctx: DashboardContext, agentId: string): Promise<void> {
  if (typeof agentId === 'string' && isRunId(agentId)) await ctx.preferences.unpinDeleted(agentId)
}

/** The editors installed on this server (#727), for the "Preferred editor" picker. */
export async function onEditors(): Promise<EditorInfo[]> {
  return detectEditors().catch(() => [])
}
