import type { GhRunner } from './gh.js'

/**
 * Whether an account may merge into a repository: it takes write access, and no ruleset that keeps
 * the account from updating the branch. A ruleset with "Restrict updates" lets only the accounts on
 * its bypass list update a branch, by a merge too, and GitHub refuses the others' with an error
 * that names no ruleset (#3225).
 */
export interface MayMerge {
  /** Whether the account may write to the repository: what a push to it takes. */
  write: boolean
  merge: boolean
  /** The ruleset that keeps an account with write access from merging. */
  ruleset?: ForbiddingRuleset
}

/** A ruleset that forbids the account to update `branch`: its name, and its page on GitHub where GitHub gives one. */
export interface ForbiddingRuleset {
  name: string
  branch: string
  url?: string
}

/** Whether the account `gh` works as may merge into `base` (default: the default branch) of `repo` (`owner/repo`). Throws when GitHub did not answer. */
export async function readMayMerge(repo: string, base: string | undefined, cwd: string, gh: GhRunner): Promise<MayMerge> {
  const [push, main] = (await gh(['api', `repos/${repo}`, '--jq', '[(.permissions.push // false), .default_branch] | @tsv'], cwd)).trim().split('\t')
  if (push !== 'true') return { write: false, merge: false }
  const branch = base ?? main
  const ruleset = branch ? await forbiddingRuleset(repo, branch, cwd, gh) : undefined
  return { write: true, merge: ruleset === undefined, ...(ruleset !== undefined ? { ruleset } : {}) }
}

/** GitHub's words for a private repository whose plan has no rulesets: none applies there. */
const NO_RULESETS = /upgrade to github/i

/**
 * The ruleset that forbids the account `gh` works as to update `branch` of `repo`, by a merge too: one
 * of the repository's or its organization's, active on the branch, that the account can never bypass.
 * Throws when GitHub did not answer.
 */
export async function forbiddingRuleset(repo: string, branch: string, cwd: string, gh: GhRunner): Promise<ForbiddingRuleset | undefined> {
  // GitHub lists here only the rules of active rulesets.
  const restricting = await gh(['api', `repos/${repo}/rules/branches/${encodeURIComponent(branch)}?per_page=100`, '--jq', '[.[] | select(.type == "update") | .ruleset_id] | unique | .[]'], cwd).catch((err: unknown) => {
    if (NO_RULESETS.test(String(err))) return ''
    throw err
  })
  for (const id of restricting.split('\n').filter(Boolean)) {
    const { name, bypass, url } = JSON.parse(await gh(['api', `repos/${repo}/rulesets/${id}`, '--jq', '{name, bypass: .current_user_can_bypass, url: ._links.html.href}'], cwd)) as { name?: unknown; bypass?: unknown; url?: unknown }
    if (bypass === 'never') return { name: String(name), branch, ...(typeof url === 'string' ? { url } : {}) }
  }
  return undefined
}
