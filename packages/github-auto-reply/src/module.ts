import { defineModule, RunOrder, type QueuedPart, type RunContext } from '@openagt/hooks'
import { nodeGhRunner, type GhRunner } from '@openagt/github'
import { GITHUB_GROUP, forgetLooks, goneFrom, noLongerAsked, parseThreads, repliesArgs } from './replies.js'

/**
 * Of the GitHub words queued to the run, about to be sent, those that no longer ask it anything: its
 * account answered them while it worked, or they are gone. Read where it works, as any account reads.
 */
export async function noLongerAskedOf(ctx: Pick<RunContext, 'workspace' | 'project' | 'facts'>, parts: readonly QueuedPart[], gh: GhRunner = nodeGhRunner()): Promise<readonly string[]> {
  const cwd = ctx.workspace ?? ctx.project?.dir
  if (cwd === undefined) return []
  const threads = parseThreads(JSON.parse(await gh(repliesArgs(), cwd)) as unknown)
  return noLongerAsked(threads, parts.map(part => part.key), ctx.facts.github?.account, goneFrom(gh, cwd))
}

/** The run checks its queued GitHub words just before it sends them. */
function checksQueued(ctx: RunContext): void {
  ctx.queuedParts = { ...ctx.queuedParts, [GITHUB_GROUP]: parts => noLongerAskedOf(ctx, parts) }
}

/**
 * github-auto-reply, a plugin kept per project (#2394): an agent whose pull request got a
 * maintainer's comment, a red check or a conflict answers it. Where its Enabled row is on, the
 * project's runs get its skill, whose front matter is the scheduler's row; the row's check is this
 * package's command, `github-auto-reply replies`. What the check keeps in a project's clone goes
 * when the project is removed.
 */
export default defineModule({
  name: 'github-auto-reply',
  // Its skill's row is the scheduler's: switched on, Automations comes on with it, which switches the row on and starts the scheduler.
  plugin: { scope: 'project', label: 'GitHub replies', about: 'Wakes an agent when its pull request gets a comment, a red check or a conflict.', needs: ['scheduled-agents'] },
  hooks: {
    // Its command is the check's, by name: on the PATH of the check and of the run.
    'run.skills': () => [{ name: 'reply', dir: new URL('../', import.meta.url), command: 'github-auto-reply' }],
    // The GitHub words queued to a run go with only what still asks it, checked just before they are sent.
    'run.step': [{ order: RunOrder.CONTEXT, name: 'check the queued GitHub words before they go', run: checksQueued }],
    'app.lifecycle': { projectRemoved: project => forgetLooks(project.dir) },
  },
})
