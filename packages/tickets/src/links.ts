import { projectRoot } from '@openagt/sessions/folder'
import { projectId } from '@openagt/plugins'
import { dashboardUrl } from '@openagt/local-data/secure-address'
import type { GitRunner } from '@openagt/git'

// A ticket's links, for an agent to paste where it names the ticket on the git host (#3003): its page
// on the dashboard, and the words that link it. The git host's command knows nothing of tickets: what
// names a ticket is the agent's text, as this package's skill says to write it.

/** A ticket's page on the dashboard at `base`, in the project whose folder is `root`: the project by its address there, its folder's name as its id writes it. */
export function ticketPage(base: string, root: string, file: string): string {
  return `${base}/${encodeURIComponent(projectId(root).replace(/-[^-]+$/, ''))}/tickets/${encodeURIComponent(file)}`
}

/** What names a ticket on the git host: "Ticket" linking its page `url`. */
export const ticketLink = (url: string): string => `[Ticket](${url})`

/** A ticket with its page and its link. */
export type Linked<T> = T & { url: string; link: string }

/** Each ticket of the project at `cwd` with its page and its link ({@link ticketLink}); as they are outside any project. */
export async function withLinks<T extends { file: string }>(
  tickets: readonly T[],
  cwd: string,
  git: GitRunner,
  env: NodeJS.ProcessEnv = process.env,
): Promise<(T | Linked<T>)[]> {
  const root = await projectRoot(cwd, git).catch(() => undefined)
  if (root === undefined) return [...tickets]
  const base = await dashboardUrl(env)
  return tickets.map(ticket => {
    const url = ticketPage(base, root, ticket.file)
    return { ...ticket, url, link: ticketLink(url) }
  })
}
