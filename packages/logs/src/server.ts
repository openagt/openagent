import { nodeGitRunner } from '@openagt/git-branches'
import { read, type RpcHost } from '@openagt/hooks/rpc'
import type { PersonActivity } from './people.js'
import { newestRuns, peopleAt, records } from './reads.js'
import { publicCard, type RunCard } from '@openagt/agent-driver'

// The logs' server part (`@openagt/hooks/rpc`): what their page and their Overview card read, as
// the command prints it (`reads.ts`). What a caller sends is checked here, whatever its type says:
// it comes from a page.

/** One of a run's pull requests: a copy's of another repository names the copy (`repo`). */
export interface ShownPr {
  number: number
  url: string
  repo?: string
}

/**
 * A run as a list shows it: its card, less the writer's own key, with the person it is kept under;
 * `noProject` for a session with no project that had a copy of the project, with the `copies` it
 * had; `prs`, every pull request it opened, when it opened more than its card names.
 */
export type ShownRun = Omit<RunCard, 'caller'> & { person: string; noProject?: true; copies?: string[]; prs?: ShownPr[] }

/** A run's pull requests, each once: the ones it opened before, the one its card names now, then its copies', as its writer's key keeps them. */
export function prsOf(card: RunCard): ShownPr[] {
  const listed = (value: unknown): ShownPr[] =>
    Array.isArray(value) ? value.flatMap(pr => (pr && typeof pr === 'object' && typeof pr.number === 'number' && typeof pr.url === 'string' ? [{ number: pr.number as number, url: pr.url as string, ...(typeof pr.repo === 'string' ? { repo: pr.repo as string } : {}) }] : [])) : []
  const own = card.pr
  const earlier = listed(card.caller?.['earlierPrs']).filter(pr => pr.url !== own?.url).map(({ number, url }) => ({ number, url }))
  return [...earlier, ...(own ? [{ number: own.number, url: own.url }] : []), ...listed(card.caller?.['copyPrs']).filter(pr => pr.repo !== undefined)]
}

/** The repos a session with no project had copies of, by their names in its folder, as its runner's mark keeps them. */
function copiesOf(card: RunCard): string[] {
  const repos = (card.caller?.['runner'] as { repos?: unknown } | undefined)?.repos
  return Array.isArray(repos) ? repos.flatMap(repo => (typeof repo?.name === 'string' ? [repo.name as string] : [])) : []
}

const DAY = 86_400_000

/** A count a page asks for: a whole number above 0. */
function count(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new Error(`${name} is a whole number above 0`)
  return value
}

/** The project's newest `limit` runs, newest first: what `logs --limit` prints. */
export const runs = read(async (host: RpcHost, input: { limit: number }): Promise<ShownRun[]> => {
  const cards = await newestRuns(await records(host.root, nodeGitRunner()), count('limit', input.limit))
  return cards.map(({ person, noProject, ...card }) => {
    const prs = prsOf(card)
    return { ...publicCard(card), person, ...(noProject ? { noProject, copies: copiesOf(card) } : {}), ...(prs.length > 1 ? { prs } : {}) }
  })
})

/** Who works in the project, with what they did in the last `days` days: what `logs people` prints. */
export const people = read(
  async (host: RpcHost, input: { days: number }): Promise<PersonActivity[]> => peopleAt(host.root, Date.now() - count('days', input.days) * DAY, nodeGitRunner()),
)
