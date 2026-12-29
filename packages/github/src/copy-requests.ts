import type { CopyPullRequest } from '@openagt/sessions'

/**
 * The copies' requests recorded before with the ones read now, each once by its address, a read one
 * naming its branch where the recorded one did not: each copy's together, oldest first (by number,
 * which a repository gives in the order its requests are opened), the copies in the order they first
 * appear.
 */
export function keptByCopy(before: readonly CopyPullRequest[], read: readonly CopyPullRequest[]): CopyPullRequest[] {
  const all: CopyPullRequest[] = []
  for (const pr of [...before, ...read]) {
    const at = all.findIndex(one => one.url === pr.url)
    if (at === -1) all.push(pr)
    else if (all[at]!.branch === undefined && pr.branch !== undefined) all[at] = { ...all[at]!, branch: pr.branch }
  }
  const repos = [...new Set(all.map(pr => pr.repo))]
  return repos.flatMap(repo => all.filter(pr => pr.repo === repo).sort((a, b) => a.number - b.number))
}
