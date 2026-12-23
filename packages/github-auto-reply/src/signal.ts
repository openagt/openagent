import { errorMessage } from '@openagt/git-branches'

/**
 * The signal that a comment was written (#3044): GitHub is asked every {@link ASK_EVERY_MS} for the newest comment of an issue or
 * a pull request, and of a line of one, and a line is printed when either changed. It says no more: the check it wakes
 * (`replies.ts`) reads what is new, and looks every 15 seconds without it too, so a signal that is lost costs only time.
 *
 * GitHub's list of comments has one in under a second, where its list of issues and pull requests takes 5 to 6. An answer that
 * is unchanged, HTTP 304, does not count towards the account's hourly limit. Asked with `fetch`: a `gh` for each question,
 * every three seconds for each project, would keep the computer busy.
 */

export const ASK_EVERY_MS = 3_000

/** How long it waits at most to ask again while GitHub does not answer: twice as long each time, up to this. */
const WAIT_MOST_MS = 60_000

const LISTS = ['issues/comments', 'pulls/comments'] as const

export interface SignalDeps {
  /** The repository, `owner/name`, and the token of the account it is asked as. */
  repo: string
  token: string
  /** Called when a comment came, was edited or was deleted. */
  signal: () => void
  log: (line: string) => void
  /** Ends it. */
  until: AbortSignal
  fetch?: typeof fetch
  /** Waits, or less once `until` ends it. */
  wait?: (ms: number, until: AbortSignal) => Promise<void>
}

const waiting = (ms: number, until: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    if (until.aborted) return resolve()
    const over = (): void => {
      clearTimeout(timer)
      until.removeEventListener('abort', over)
      resolve()
    }
    const timer = setTimeout(over, ms)
    until.addEventListener('abort', over)
  })

/** Signal each change until `until`. A token GitHub refuses ends it with an error: started again, it reads the account's token anew. */
export async function signalComments({ repo, token, signal, log, until, fetch: ask = fetch, wait = waiting }: SignalDeps): Promise<void> {
  const etags = new Map<string, string>()
  const changed = async (list: string): Promise<boolean> => {
    const had = etags.get(list)
    const answer = await ask(`https://api.github.com/repos/${repo}/${list}?sort=updated&direction=desc&per_page=1`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'openagent', ...(had !== undefined ? { 'if-none-match': had } : {}) },
      signal: AbortSignal.any([until, AbortSignal.timeout(20_000)]),
    })
    await answer.arrayBuffer()
    if (answer.status === 304) return false
    if (answer.status === 401) throw new Unauthorized('GitHub refused the token: HTTP 401')
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`)
    const etag = answer.headers.get('etag')
    if (etag !== null) etags.set(list, etag)
    // The first answer says what is there already.
    return had !== undefined && etag !== had
  }
  let failed = 0
  while (!until.aborted) {
    const asked = await Promise.allSettled(LISTS.map(changed))
    if (until.aborted) return
    if (asked.some(one => one.status === 'fulfilled' && one.value)) signal()
    const refused = asked.find(one => one.status === 'rejected')
    if (refused?.reason instanceof Unauthorized) throw refused.reason
    if (refused !== undefined && failed === 0) log(`[github-auto-reply] no signal of new comments while GitHub does not answer, the look every 15 seconds goes on: ${errorMessage(refused.reason)}`)
    failed = refused !== undefined ? failed + 1 : 0
    await wait(Math.min(ASK_EVERY_MS * 2 ** Math.min(failed, 10), WAIT_MOST_MS), until)
  }
}

class Unauthorized extends Error {}
