import type { AttentionFix } from '@openagt/ui/plugin'
import type { ReachedRepo } from './reach.js'

/**
 * Something of the person's that agents can reach on this computer, as Settings › Safe lists it:
 * a login of theirs, a repository an agent's account was given. Where a step of the first ones waits
 * on the person, a warning holds until what it says is no longer so: nothing dismisses it.
 */
export interface Warning {
  /** Which warning this is: the same thing found again keeps its id. */
  id: string
  /** Agents reach an account of the person's own, or run where they reach their files: a red bar on every page, until it is fixed. */
  critical?: true
  /** What agents can reach, in a sentence's words: "@ann is signed in with `gh` on this computer". */
  words: string
  /** How to end it, or what it means: a few words, with a command in backticks where one does it. */
  detail?: string
  /** What it counts, a row each: the repositories an account was given, each with its visibility and its access. */
  list?: readonly ReachedRepo[]
  fix?: AttentionFix
  /** What the red bar says, with the fix as its press, in place of how many critical warnings there are: markdown's bold alone. */
  bar?: string
}

/** What a look is asked with. */
export interface WarningsArgs {
  /**
   * The person pressed "Check again", or just switched Safe Mode on: look now, rather than answer
   * what was found before, and look also where a look may ask them something (an SSH key held by a
   * password manager asks at each use).
   */
  again?: true
  /** Settings › Safe asks, not the red bar: looked at with Safe Mode off too. */
  page?: true
}

/** The fix of the warning that the person's `gh` is signed in: the dashboard's action that signs it out. */
export const GH_SIGN_OUT = 'gh-sign-out'

/** The login a warning that `gh` is signed in is about, by its id (`gh:<login>`); none for any other warning. */
export function ghLoginOf(id: string | undefined): string | undefined {
  return id?.startsWith('gh:') && id.length > 3 ? id.slice(3) : undefined
}
