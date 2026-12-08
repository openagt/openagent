import { listCopiedSessions, listRuns, type RunCard } from '@openagt/agent-driver'
import { COMMENT_MARK, accountLogins, accountsRoot, nodeGhRunner, type GhRunner } from '@openagt/github'
import { AGENT_MARK, MAINTAINERS, MENTION, named } from './replies.js'

/**
 * The new issues an agent answers within a minute or two (#2588): the check of the answer-issue
 * row, which has `each`, so the scheduler starts one run per item, its record naming the issue
 * (`for`). The run reads the issue once and comments with one of three answers: it fixes it now, a
 * ticket is made, or a question back.
 *
 * New is opened since the row was switched on on this machine (`since`), and still open. Left out:
 * - an issue a run of this machine is for, from any row: answered already, or a maintainer called
 *   the agent there and `reply` started a run for it;
 * - one that calls the agent as it opens, a maintainer's `/agent` or `@` and an agent's account:
 *   `reply` starts its run, maybe in the same tick, before either run has a record;
 * - one an agent answered, from this machine or another (a comment with an agent's mark);
 * - one an agent opened (its mark, or one of OpenAgent's accounts);
 * - one a maintainer commented on before any look saw it: a person took it.
 *
 * One GitHub call a look: the {@link ISSUES_LIMIT} issues opened last.
 */

/** How many of the issues opened last a look reads: more than open in the seconds between two looks. */
export const ISSUES_LIMIT = 20

const QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: ${ISSUES_LIMIT}, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { number title url createdAt body author { login } authorAssociation comments(last: 30) { nodes { body author { login } authorAssociation } } }
    }
  }
}`

/** The gh command line of the one read: the repository is the one the working directory is in. */
export function issuesArgs(): string[] {
  return ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${QUERY}`]
}

/** A new issue as the scheduler is told it: what its run is for, and its first words. */
export interface NewIssue {
  for: string
  text: string
}

type Node = Record<string, unknown>

const nodes = (value: unknown): Node[] => {
  const list = (value as { nodes?: unknown } | null | undefined)?.nodes
  return Array.isArray(list) ? list.filter((n): n is Node => typeof n === 'object' && n !== null) : []
}
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const author = (node: Node): string | undefined => {
  const login = (node['author'] as Node | null | undefined)?.['login']
  return typeof login === 'string' && login !== '' ? login : undefined
}
const maintainer = (node: Node): boolean => MAINTAINERS.has(String(node['authorAssociation']))
const agentWrote = (node: Node, agents: readonly string[]): boolean => {
  const body = text(node['body'])
  const login = author(node)?.toLowerCase()
  return body.includes(COMMENT_MARK) || body.includes(AGENT_MARK) || (login !== undefined && agents.some(one => one.toLowerCase() === login))
}

/**
 * The issues of GitHub's answer `output` that a new run answers: opened after `since`, none a run of
 * `cards` is for, nor one that calls the agent, that an agent opened or answered, or that a
 * maintainer commented on. `agents` are OpenAgent's GitHub accounts, by login.
 */
export function newIssues(output: unknown, cards: readonly RunCard[], since: string, agents: readonly string[] = []): NewIssue[] {
  const repository = ((output as Node | null)?.['data'] as Node | null | undefined)?.['repository'] as Node | null | undefined
  const taken = new Set(cards.flatMap(card => (typeof card.caller?.['for'] === 'string' ? [card.caller['for']] : [])))
  return nodes(repository?.['issues']).flatMap(issue => {
    const url = issue['url']
    const number = issue['number']
    const at = text(issue['createdAt'])
    if (typeof url !== 'string' || typeof number !== 'number' || !(Date.parse(at) > Date.parse(since)) || taken.has(url)) return []
    const body = text(issue['body'])
    if (agentWrote(issue, agents) || (maintainer(issue) && (MENTION.test(body) || named(body, agents) !== undefined))) return []
    if (nodes(issue['comments']).some(comment => agentWrote(comment, agents) || maintainer(comment))) return []
    const by = author(issue)
    return [{ for: url, text: `A new issue: #${number}, "${text(issue['title'])}" (${url}), opened by ${by !== undefined ? `@${by}` : 'someone'}${maintainer(issue) ? ', who can write to the project' : ''}.` }]
  })
}

/** The new issues of the repository at `repo` that a run answers, as the answer-issue row's check reads them. Throws when GitHub cannot answer. */
export async function listNewIssues(
  repo: string,
  deps: {
    since: string
    gh?: GhRunner
    runs?: () => Promise<RunCard[]>
    /** OpenAgent's GitHub accounts, by login. */
    agents?: () => readonly string[]
  },
): Promise<NewIssue[]> {
  const cards = await (deps.runs ?? (async () => [...(await listRuns(repo)), ...(await listCopiedSessions(repo))]))()
  const answered = await (deps.gh ?? nodeGhRunner())(issuesArgs(), repo)
  return newIssues(JSON.parse(answered) as unknown, cards, deps.since, (deps.agents ?? (() => accountLogins(accountsRoot())))())
}
