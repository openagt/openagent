import { HOST } from './accounts.js'
import { errorMessage } from '@openagt/git-branches'
import type { GhRunner } from './gh.js'

/**
 * The repositories of a GitHub user or organization, as an account of OpenAgent's sees them:
 * what the dashboard's project picker lists beside the repos on the computer, to be cloned when
 * picked. Asked of `gh` as that account, so a private one it can read is listed too.
 */

/** A repository as the picker lists it. */
export interface ListedRepo {
  /** `github.com/<owner>/<name>`: the repository's one name on every machine. */
  address: string
  url: string
  private: boolean
  pushedAt?: string
  description?: string
}

/** How many repositories one listing asks for. */
export const REPOS_LIMIT = 300

export async function listRepos(gh: GhRunner, cwd: string, owner: string): Promise<ListedRepo[]> {
  let said: unknown
  try {
    said = JSON.parse(await gh(['repo', 'list', owner, '--limit', String(REPOS_LIMIT), '--json', 'nameWithOwner,url,isPrivate,pushedAt,description'], cwd))
  } catch (err) {
    throw new Error(`GitHub did not list ${owner}'s repositories: ${errorMessage(err)}`)
  }
  const repos: ListedRepo[] = []
  for (const row of Array.isArray(said) ? said : []) {
    const { nameWithOwner, url, isPrivate, pushedAt, description } = (row ?? {}) as Record<string, unknown>
    if (typeof nameWithOwner !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(nameWithOwner) || typeof url !== 'string' || !url.startsWith('https://')) continue
    repos.push({
      address: `${HOST}/${nameWithOwner}`,
      url,
      private: isPrivate === true,
      ...(typeof pushedAt === 'string' ? { pushedAt } : {}),
      ...(typeof description === 'string' && description.trim() ? { description: description.trim() } : {}),
    })
  }
  return repos.sort((a, b) => (b.pushedAt ?? '').localeCompare(a.pushedAt ?? ''))
}

/** What fetches a page of GitHub's public API: `fetch` by default. */
export type PublicFetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/** How many repositories one page of GitHub's public API holds at most. */
const PAGE = 100

/**
 * The public repositories a GitHub user owns, read from GitHub's public API with no login: a
 * person's own (human) account's, which OpenAgent has no token of. GitHub answers 60 such reads an
 * hour per address, so they are read in pages of {@link PAGE}, at most {@link REPOS_LIMIT}, the
 * newest pushed first.
 */
export async function listPublicRepos(login: string, fetcher: PublicFetch = fetch): Promise<ListedRepo[]> {
  const repos: ListedRepo[] = []
  for (let page = 1; repos.length < REPOS_LIMIT; page++) {
    let said: unknown
    try {
      const answer = await fetcher(`https://api.github.com/users/${encodeURIComponent(login)}/repos?type=owner&sort=pushed&per_page=${PAGE}&page=${page}`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'openagent' },
        signal: AbortSignal.timeout(10_000),
      })
      if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`)
      said = await answer.json()
    } catch (err) {
      throw new Error(`GitHub did not list ${login}'s public repositories: ${errorMessage(err)}`)
    }
    const rows = Array.isArray(said) ? said : []
    for (const row of rows) {
      const { full_name: nameWithOwner, html_url: url, private: hidden, pushed_at: pushedAt, description } = (row ?? {}) as Record<string, unknown>
      // Public alone: the API answers no other with no login, and a row saying otherwise is not one to list.
      if (hidden !== false || typeof nameWithOwner !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(nameWithOwner) || typeof url !== 'string' || !url.startsWith('https://')) continue
      repos.push({
        address: `${HOST}/${nameWithOwner}`,
        url,
        private: false,
        ...(typeof pushedAt === 'string' ? { pushedAt } : {}),
        ...(typeof description === 'string' && description.trim() ? { description: description.trim() } : {}),
      })
    }
    if (rows.length < PAGE) break
  }
  return repos.slice(0, REPOS_LIMIT).sort((a, b) => (b.pushedAt ?? '').localeCompare(a.pushedAt ?? ''))
}
