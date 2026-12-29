import type { Plugins } from '@openagt/plugins'
import type { GithubPlugin, PullRequestMergedArgs } from './plugin.js'

/**
 * A pull request of the project merged: every plugin on there that closes something then
 * (`GithubPlugin`) is told, in the distribution's order. Answers what they closed, in that order.
 * One that throws closed nothing, and the others are still told.
 */
export async function tellPullRequestMerged(plugins: Plugins, args: PullRequestMergedArgs): Promise<string[]> {
  const closed: string[] = []
  for (const module of await plugins.on<GithubPlugin>(args.project)) {
    try {
      closed.push(...((await module.github?.pullRequestMerged?.(args)) ?? []))
    } catch (error) {
      plugins.report(module.name, 'github.pullRequestMerged', error)
    }
  }
  return closed
}
