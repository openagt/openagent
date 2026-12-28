import type { Hooks } from '@openagt/hooks'
import type { GithubPlugin, PullRequestMergedArgs } from './plugin.js'

/**
 * A pull request of the project merged: every plugin on there that closes something then
 * (`GithubPlugin`) is told, in the distribution's order. Answers what they closed, in that order.
 * One that throws closed nothing, and the others are still told.
 */
export async function tellPullRequestMerged(hooks: Hooks, args: PullRequestMergedArgs): Promise<string[]> {
  const closed: string[] = []
  for (const module of await hooks.on<GithubPlugin>(args.project)) {
    try {
      closed.push(...((await module.github?.pullRequestMerged?.(args)) ?? []))
    } catch (error) {
      hooks.report(module.name, 'github.pullRequestMerged', error)
    }
  }
  return closed
}
