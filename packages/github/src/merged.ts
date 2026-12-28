import type { Hooks } from '@openagt/hooks'
import { pullRequestMerged, type PullRequestMergedArgs } from './plugin.js'

/**
 * A pull request of the project merged: every plugin on there that closes something then
 * (`pullRequestMerged`) is told, in the distribution's order. Answers what they closed, in that order.
 * One that throws closed nothing, and the others are still told.
 */
export async function tellPullRequestMerged(hooks: Hooks, args: PullRequestMergedArgs): Promise<string[]> {
  const closed: string[] = []
  for (const { module, value: merged } of await hooks.added(pullRequestMerged, { project: args.project })) {
    try {
      closed.push(...(await merged(args)))
    } catch (error) {
      hooks.report(module, 'pull request merged', error)
    }
  }
  return closed
}
