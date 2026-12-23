import type { RunContext } from '@openagt/hooks'
import { projectId } from '@openagt/projects'
import { projectUrl } from './comment.js'

/**
 * Everything an agent posts on GitHub links its session (#3035): its reader follows it up there,
 * and a comment on it finds the session. The link is in the header `github open` and
 * `github comment` write; the agent is told, as its session starts, to put the same header on what
 * it posts any other way (`gh issue create`), as `github header` prints it (#3052).
 */

/** Where the sessions of the project at `root` are on the dashboard at `base`, and with no `root` those of no project. */
export function sessionsPage(base: string, root: string | undefined): string {
  // The project by its address on the dashboard: its folder's name, as its id writes it.
  return projectUrl(base, root === undefined ? 'session' : projectId(root).replace(/-[^-]+$/, ''))
}

/** What the agent is told: the command, not the header itself, which changes when the session changes model. */
export const HEADER_LINE = [
  'Everything you post on GitHub, on any repository, opens with your header, on its first line: what you run on, and a link to your session.',
  'Open pull requests with `github open` and comment with `github comment`: they write the header for you.',
  'In what you post any other way, such as an issue or a discussion, put it yourself, exactly as `github header` prints it: `{ github header | jq -r .header; echo; cat <text file>; } | gh issue create --title "<title>" --body-file -`.',
  'Keep it when you edit a text.',
].join(' ')

/** Tell the agent to open what it posts with its header: only a run that works as an account of OpenAgent's. */
export function tellHeader(ctx: RunContext): void {
  if (ctx.facts.github?.account === undefined) return
  ctx.context.push({ text: HEADER_LINE })
}
