import type { RunContext } from '@openagt/hooks'
import { dashboardUrl } from '@openagt/hooks/secure-address'
import { projectId } from '@openagt/projects'
import { projectUrl, sessionLink } from './comment.js'

/**
 * Everything an agent posts on GitHub links its session (#3035): its reader follows it up there,
 * and a comment on it finds the session. `github open` and `github comment` write the link; the
 * agent is told it as its session starts, for what it posts any other way (`gh issue create`).
 */

/** Where the sessions of the project at `root` are on the dashboard at `base`, and with no `root` those of no project. */
export function sessionsPage(base: string, root: string | undefined): string {
  // The project by its address on the dashboard: its folder's name, as its id writes it.
  return projectUrl(base, root === undefined ? 'session' : projectId(root).replace(/-[^-]+$/, ''))
}

/** What the agent is told, `link` being its session's. */
export function sessionLinkLine(link: string): string {
  return [
    `Everything you post on GitHub, on any repository, opens with a link to your session, on its first line: \`${link}\`.`,
    'Open pull requests with `github open` and comment with `github comment`: they write that line for you.',
    'Write it yourself in what you post any other way, such as an issue or a discussion, and keep it when you edit a text.',
  ].join(' ')
}

/** Tell the agent its session's link: only a run that works as an account of OpenAgent's. */
export async function tellSessionLink(ctx: RunContext): Promise<void> {
  if (ctx.facts.github?.account === undefined) return
  const page = sessionsPage(await dashboardUrl({ ...process.env, ...ctx.env }), ctx.project?.dir)
  const { caller } = ctx.options
  ctx.context.push({ text: sessionLinkLine(sessionLink(caller && { person: true, login: caller.login }, `${page}/${encodeURIComponent(ctx.id)}`)) })
}
