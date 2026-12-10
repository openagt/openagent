import { listCopiedSessions, listRuns, type RunCard } from '@openagt/agent-driver'
import { COMMENT_MARK, accountLogins, accountsRoot, calledAs, nodeGhRunner, peopleLogins, type CalledAs, type GhRunner } from '@openagt/github'
import { AGENT_MARK, ANSWER_ISSUE, MAINTAINERS, callIn, callable } from './replies.js'

/**
 * The new issues an agent answers within a minute or two (#2588): the check of the answer-issue
 * row, which has `each`, so the scheduler starts one run per item, its record naming the issue
 * (`for`). The run reads the issue once and comments with one of three answers: it fixes it now, a
 * ticket is made, or a question back.
 *
 * New is opened since the row was switched on on this machine (`since`), and still open. Left out:
 * - an issue a run of this machine is for, from any row: answered already, or a maintainer called
 *   the agent there and `reply` started a run for it;
 * - one that calls the agent as it opens, a maintainer's `/agent` or `@` and an agent's account
 *   (not a person's own, `callable`): `reply` starts its run, maybe in the same tick, before either
 *   run has a record;
 * - one an agent answered, from this machine or another (a comment with an agent's mark), or took:
 *   someone other than whoever opened it put 👀 on it, as a run puts its own as it starts (#2665);
 * - one an agent opened: one of OpenAgent's accounts, whatever its body says. A person may write
 *   🤖 or paste an agent's words in their own issue, and it is still theirs to be answered;
 * - one a maintainer commented on before any look saw it: a person took it.
 *
 * One GitHub call a look: the {@link ISSUES_LIMIT} issues opened last.
 *
 * Whoever opened an issue is its run's caller, as a call's writer is for `reply`: on a machine shared
 * by a team, a teammate with an agent account here has their own agent answer it, on their accounts
 * ({@link calledAs}). Anyone else's issue, and a teammate's who has no agent account here, is
 * answered by the project's own agent, as the account runs use.
 *
 * While a run answers its issue, the issue is that run's: update-tickets, which brings new issues
 * across as tickets too, makes none for it ({@link answering}), or the two write one each (#2610).
 */

/** How many of the issues opened last a look reads: more than open in the seconds between two looks. */
export const ISSUES_LIMIT = 20

const QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: ${ISSUES_LIMIT}, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes {
        number title url createdAt body author { login } authorAssociation
        reactions(content: EYES, last: 20) { nodes { user { login } } }
        comments(last: 30) { nodes { body author { login } authorAssociation } }
      }
    }
  }
}`

/** The gh command line of the one read: the repository is the one the working directory is in. */
export function issuesArgs(): string[] {
  return ['api', 'graphql', '-F', 'owner={owner}', '-F', 'name={repo}', '-f', `query=${QUERY}`]
}

/** A new issue as the scheduler is told it: what its run is for, and its first words; for a teammate's, theirs (`by`), and the account their agent works as. */
export interface NewIssue {
  for: string
  text: string
  /** Whoever opened it, when the run is theirs. */
  by?: string
  gitAccount?: string
  /** Whose run it is, when not `by`'s. */
  person?: string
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
const byAgent = (node: Node, agents: readonly string[]): boolean => {
  const login = author(node)?.toLowerCase()
  return login !== undefined && agents.some(one => one.toLowerCase() === login)
}
/** A comment an agent wrote: by one of OpenAgent's accounts, or with an agent's mark, as an agent on another machine signs. */
const agentWrote = (node: Node, agents: readonly string[]): boolean => {
  const body = text(node['body'])
  return body.includes(COMMENT_MARK) || body.includes(AGENT_MARK) || byAgent(node, agents)
}

/** Whether someone other than whoever opened the issue put 👀 on it: an agent took it. */
const seenByOthers = (issue: Node): boolean => {
  const opener = author(issue)?.toLowerCase()
  return nodes(issue['reactions']).some(eye => {
    const by = (eye['user'] as Node | null | undefined)?.['login']
    return typeof by === 'string' && by.toLowerCase() !== opener
  })
}

/**
 * The issues of GitHub's answer `output` that a new run answers, each with whoever opened it (`by`): opened after `since`, none a run of
 * `cards` is for, nor one that calls the agent, that one of OpenAgent's accounts opened or an agent answered or took, or that a
 * maintainer commented on. `agents` are OpenAgent's GitHub accounts, by login; `people`, the logins of this OpenAgent's people.
 */
export function newIssues(output: unknown, cards: readonly RunCard[], since: string, agents: readonly string[] = [], people: readonly string[] = []): NewIssue[] {
  const repository = ((output as Node | null)?.['data'] as Node | null | undefined)?.['repository'] as Node | null | undefined
  const taken = new Set(cards.flatMap(card => (typeof card.caller?.['for'] === 'string' ? [card.caller['for']] : [])))
  return nodes(repository?.['issues']).flatMap(issue => {
    const url = issue['url']
    const number = issue['number']
    const at = text(issue['createdAt'])
    if (typeof url !== 'string' || typeof number !== 'number' || !(Date.parse(at) > Date.parse(since)) || taken.has(url)) return []
    const body = text(issue['body'])
    if (byAgent(issue, agents) || seenByOthers(issue) || (maintainer(issue) && callIn(body, callable(agents, people)) !== undefined)) return []
    if (nodes(issue['comments']).some(comment => agentWrote(comment, agents) || maintainer(comment))) return []
    const by = author(issue)
    return [{ for: url, text: `A new issue: #${number}, "${text(issue['title'])}" (${url}), opened by ${by !== undefined ? `@${by}` : 'someone'}${maintainer(issue) ? ', who can write to the project' : ''}.`, ...(by !== undefined ? { by } : {}) }]
  })
}

/** The runs of the project at `repo`, and of the sessions that worked on a copy of it. */
const projectRuns = async (repo: string): Promise<RunCard[]> => [...(await listRuns(repo)), ...(await listCopiedSessions(repo))]

/** An issue an answer-issue run is answering now: the issue's address, and the run's id. */
export interface Answering {
  for: string
  run: string
}

/** The issues the answer-issue runs of `cards` that are running are for, oldest run first. */
export function answering(cards: readonly RunCard[]): Answering[] {
  return cards
    .flatMap(card => (card.status === 'running' && card.intent !== undefined && ANSWER_ISSUE.test(card.intent) && typeof card.caller?.['for'] === 'string' ? [{ for: card.caller['for'], run: card.id }] : []))
    .sort((a, b) => a.run.localeCompare(b.run))
}

/** The issues of the repository at `repo` that an answer-issue run of its records is answering now. */
export async function listAnswering(repo: string, deps: { runs?: () => Promise<RunCard[]> } = {}): Promise<Answering[]> {
  return answering(await (deps.runs ?? (() => projectRuns(repo)))())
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
    /** The logins of this OpenAgent's people: one of OpenAgent's accounts among them is a person's own. */
    people?: () => Promise<readonly string[]>
    /** The account an issue's opener's run works as ({@link calledAs}): none off a team. */
    calledAs?: (opener: string) => Promise<CalledAs | undefined>
  },
): Promise<NewIssue[]> {
  const cards = await (deps.runs ?? (() => projectRuns(repo)))()
  const answered = await (deps.gh ?? nodeGhRunner())(issuesArgs(), repo)
  const people = await (deps.people ?? (() => peopleLogins()))()
  const found = newIssues(JSON.parse(answered) as unknown, cards, deps.since, (deps.agents ?? (() => accountLogins(accountsRoot())))(), people)
  // Asked once per opener: a teammate's issue is their agent's; anyone else's, one with no agent account here too, the project's.
  const asked = new Map<string, Promise<CalledAs | undefined>>()
  const askCalledAs = deps.calledAs ?? (opener => calledAs(opener))
  return Promise.all(
    found.map(async ({ by, ...issue }) => {
      if (by === undefined) return issue
      const key = by.toLowerCase()
      if (!asked.has(key)) asked.set(key, askCalledAs(by))
      const called = await asked.get(key)!
      return called?.ok ? { ...issue, by, gitAccount: called.login, ...(called.for !== undefined ? { person: called.for } : {}) } : issue
    }),
  )
}
