import { defineSetting, type Settings } from '@openagt/plugins'
import { repositoryAddress } from '@openagt/git'

// Settings › Auto reply (#3467): what agents do on GitHub with nobody asking, in each repo: nothing until a person switches
// it on there, then each thing whose box is ticked. What a person writes to an agent, a mention or a comment where it works, has no
// box: it is always answered.

/**
 * What starts a session, or has the session of a pull request go on, with nobody asking: a new issue, by who opened
 * it, and a new discussion; and on an agent's own pull request its failed checks, its conflict, commits someone pushed, and its merge.
 */
export const TRIGGERS = ['issues', 'agentIssues', 'discussions', 'checks', 'conflicts', 'commits', 'merges'] as const
export type Trigger = (typeof TRIGGERS)[number]

/**
 * Auto reply in a repo, as a person set it: since when it is on, ISO, off without; and the boxes they changed, each `false`
 * for one they unticked, or since when they ticked it again, ISO. A box nobody changed is ticked.
 */
export interface AutoReply {
  on?: string
  boxes?: Readonly<Partial<Record<Trigger, string | false>>>
}

/** Auto reply in each repo, by its address (`github.com/me/shop`), and at {@link OTHER_REPOS}. */
export type AutoReplies = Readonly<Record<string, AutoReply>>

/** The repos that are no project's, all as one, with no boxes. OpenAgent hears there what people write to an agent, and the commits pushed to its pull requests: auto reply on reviews these. */
export const OTHER_REPOS = 'other'

/**
 * After when what came counts for `trigger`, epoch ms: never where auto reply is off or the box unticked, else since a person
 * switched it on, or ticked the box again. So what came while it was off starts nothing, all at once, as it is switched on.
 */
export function countsAfter(trigger: Trigger, { on, boxes }: AutoReply): number {
  const box = boxes?.[trigger]
  if (on === undefined || box === false) return Infinity
  return Math.max(Date.parse(on), box !== undefined ? Date.parse(box) : -Infinity)
}

/** What a person changes in a repo: auto reply there, or with `trigger`, that box alone. */
export interface AutoReplyChange {
  trigger?: Trigger
  on: boolean
}

/** `set` as a person changed it at `now`, ISO: what is switched on, or ticked again, counts from then on. Switched off, its boxes stay for the next time. */
export function changedAt(now: string, { on: since, boxes = {} }: AutoReply, { trigger, on }: AutoReplyChange): AutoReply {
  if (trigger !== undefined) return { ...(since !== undefined ? { on: since } : {}), boxes: { ...boxes, [trigger]: on && now } }
  return { ...(on ? { on: since ?? now } : {}), boxes }
}

/** Auto reply in each repo, on this computer. What is not valid reads as not set. */
export const AUTO_REPLY = defineSetting<AutoReplies>({
  key: 'github-auto-reply.repos',
  scope: 'computer',
  default: {},
  parse: value => (isMap(value) ? Object.fromEntries(Object.entries(value).map(([repo, set]) => [repo, autoReplyFrom(set)])) : undefined),
})

/** Auto reply in the repo of the clone at `dir`: off for one with no remote. */
export async function autoReplyIn(dir: string, settings: Settings): Promise<AutoReply> {
  const address = await repositoryAddress(dir)
  return (address !== undefined ? (await settings.get(AUTO_REPLY))[address] : undefined) ?? {}
}

function autoReplyFrom(value: unknown): AutoReply {
  if (!isMap(value)) return {}
  const boxes = isMap(value['boxes']) ? value['boxes'] : {}
  const changed = TRIGGERS.flatMap((trigger): [Trigger, string | false][] => {
    const box = boxes[trigger]
    return box === false || isTime(box) ? [[trigger, box]] : []
  })
  return { ...(isTime(value['on']) ? { on: value['on'] } : {}), ...(changed.length > 0 ? { boxes: Object.fromEntries(changed) } : {}) }
}

const isTime = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value))

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
