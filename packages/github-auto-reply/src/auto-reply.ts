import { defineSetting, type Settings } from '@openagt/plugins'
import { repositoryAddress } from '@openagt/git'

// Settings › Auto reply (#3467): what agents do on GitHub with nobody asking. What a person writes to an agent, a mention or a
// comment where it works, has no box: it is always answered.

/** What starts a session with nobody asking: a new issue, by who opened it, and a new discussion. Each repo has these boxes, once a person switches auto reply on there. */
export const NEW = ['issues', 'agentIssues', 'discussions'] as const
export type New = (typeof NEW)[number]

/**
 * What has the session of an agent's own pull request go on with nobody asking: its failed checks, its conflict, commits someone
 * pushed, and its merge. One box each, for all repos: where there is such a pull request, someone had an agent open it, and it
 * looks after it also in a repo where auto reply is off.
 */
export const FOLLOW_UPS = ['checks', 'conflicts', 'commits', 'merges'] as const
export type FollowUp = (typeof FOLLOW_UPS)[number]

/** The boxes a person changed, each `false` for one they unticked, or since when they ticked it again, ISO. A box nobody changed is ticked. */
export type Boxes<Box extends string> = Readonly<Partial<Record<Box, string | false>>>

/** Auto reply in a repo, as a person set it: since when it is on, ISO, off without; and its boxes. */
export interface RepoReply {
  on?: string
  boxes?: Boxes<New>
}

/** Auto reply as people set it on this computer: in each repo, by its address (`github.com/me/shop`), and on agents' pull requests, in all repos. */
export interface AutoReply {
  repos: Readonly<Record<string, RepoReply>>
  followUps: Boxes<FollowUp>
}

/** After when what came counts for a box, epoch ms: never for one unticked, else since a person ticked it again, so what came meanwhile starts nothing, all at once. */
export function countsAfter(box: string | false | undefined): number {
  return box === undefined ? -Infinity : box === false ? Infinity : Date.parse(box)
}

/** After when what someone opens in a repo counts for `box`, epoch ms: never where auto reply is off, and only since a person switched it on. */
export function startsAfter(box: New, { on, boxes }: RepoReply): number {
  return on === undefined ? Infinity : Math.max(Date.parse(on), countsAfter(boxes?.[box]))
}

/** What a person changes: a box for all repos, auto reply in a repo, or with `box`, that box of it alone. */
export type AutoReplyChange = { followUp: FollowUp; on: boolean } | { repo: string; box?: New; on: boolean }

/** `set` as a person changed it at `now`, ISO: what is switched on, or ticked again, counts from then on. Switched off, a repo keeps its boxes for the next time. */
export function changedAt(now: string, set: AutoReply, change: AutoReplyChange): AutoReply {
  const ticked = change.on && now
  if ('followUp' in change) return { ...set, followUps: { ...set.followUps, [change.followUp]: ticked } }
  const { on, ...was } = set.repos[change.repo] ?? {}
  const repo = change.box !== undefined ? { ...was, ...(on !== undefined ? { on } : {}), boxes: { ...was.boxes, [change.box]: ticked } } : { ...was, ...(change.on ? { on: on ?? now } : {}) }
  return { ...set, repos: { ...set.repos, [change.repo]: repo } }
}

/** Auto reply, on this computer. What is not valid reads as not set. */
export const AUTO_REPLY = defineSetting<AutoReply>({
  key: 'github-auto-reply.autoReply',
  scope: 'computer',
  default: { repos: {}, followUps: {} },
  parse: value => (isMap(value) ? { repos: Object.fromEntries(Object.entries(isMap(value['repos']) ? value['repos'] : {}).map(([repo, set]) => [repo, repoFrom(set)])), followUps: boxesFrom(FOLLOW_UPS, value['followUps']) } : undefined),
})

/** Auto reply in the repo of the clone at `dir`: off for one with no remote. */
export async function autoReplyIn(dir: string, settings: Settings): Promise<RepoReply> {
  const address = await repositoryAddress(dir)
  return (address !== undefined ? (await settings.get(AUTO_REPLY)).repos[address] : undefined) ?? {}
}

/** The boxes of agents' pull requests, for all repos. */
export const followUpsIn = async (settings: Settings): Promise<Boxes<FollowUp>> => (await settings.get(AUTO_REPLY)).followUps

function repoFrom(value: unknown): RepoReply {
  if (!isMap(value)) return {}
  const boxes = boxesFrom(NEW, value['boxes'])
  return { ...(isTime(value['on']) ? { on: value['on'] } : {}), ...(Object.keys(boxes).length > 0 ? { boxes } : {}) }
}

function boxesFrom<Box extends string>(names: readonly Box[], value: unknown): Boxes<Box> {
  const boxes = isMap(value) ? value : {}
  return Object.fromEntries(names.map(name => [name, boxes[name]] as const).filter(([, box]) => box === false || isTime(box))) as Boxes<Box>
}

const isTime = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value))

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
