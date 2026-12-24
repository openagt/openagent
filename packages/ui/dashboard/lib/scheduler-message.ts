import type { RunEvent } from '@openagt/hooks'
import { fromScheduler } from './who-acted.js'

// What the scheduler's message says, read back from the text it sent the agent, so the chat shows each comment, red
// check or conflict on its own (a thread's red checks and conflict together, as GitHub's): who wrote it, where, and its words, without what is written for the agent around them.
// The text is the github-auto-reply check's (its `replies.ts` writes each line), after the scheduler's opening
// sentence (`scheduled-agents`' `check.ts`): a thread's head, `New on your pull request #2618 (<url>):`, then one item
// a line, `- @suleimansh commented (<url>):` and the comment's words under it. A text read as no such thing is shown
// as it was sent. update-tickets' check says an issue that changed, or a pull request that merged and the tickets it
// closes, a line each. Under `On GitHub, you were handed these and have not cleared them:`, the words an ended session
// is woken for, which it was handed before (`- @suleimansh on #2725: <words> (<url>)`), are owed, not news: the chat
// says how many, no more, as the session's Owed on GitHub list names them. work-queue's check prints the queue's open
// entries, a JSON list of texts: its session works the first. plan-tickets' and triage's print the tickets their
// session queues work for, a JSON list of their paths: the chat says what the list is, then each.

/** Where an item is: a pull request, an issue or a discussion by its number, or a file and its line; and its address on GitHub. */
export interface NewsPlace {
  label: string
  url?: string
  /** The whole path of a line comment's file, its label naming the file alone. */
  path?: string
}

/** One thing the scheduler's message brought. */
export type NewsItem =
  /** Someone's words: a comment, a review, a line comment, the text of an issue that calls the agent. */
  | { kind: 'words'; login: string; did: string; place: NewsPlace; body: string }
  /** A new issue, as the reply check starts a run for it: who opened it, and its title. */
  | { kind: 'issue'; login: string; place: NewsPlace; title: string }
  /** Commits someone pushed to the agent's pull request. */
  | { kind: 'pushed'; login: string; place: NewsPlace; sha: string; headline: string; url: string }
  /** What GitHub says of a thread, no person's: its red checks and its conflict, one line each, in one item. */
  | { kind: 'github'; place: NewsPlace; lines: GitHubLine[] }
  /** An issue that changed, update-tickets' check's: the issue, and its title. */
  | { kind: 'changed'; place: NewsPlace; title: string }
  /** A pull request that merged, update-tickets' check's: who merged it, when GitHub says, its title, and the titles of the tickets it closes. */
  | { kind: 'merged'; login?: string; place: NewsPlace; title: string; tickets: string[] }
  /** The queue's entry a `/work-queue` session works, the first of those its check printed, as it is written, and how many more it printed after it; `cut` when there were more than its message holds. */
  | { kind: 'queued'; entry: string; more: number; cut?: true }
  /** What another automation's check listed, a JSON list of texts (the tickets `/plan-tickets` queues a plan for), as written, under a line saying what the list is; `cut` when there were more than its message holds. */
  | { kind: 'listed'; what: string; entries: string[]; cut?: true }
  /** Words the agent was handed before and has not cleared, said again as its ended session is woken for them: no news. */
  | { kind: 'owed' }

/** A line of what GitHub says: a check that failed, or a conflict. The text is Markdown, its links in it. */
export interface GitHubLine {
  what: 'check' | 'conflict'
  text: string
}

/** What a message of the scheduler's brought, as its text says. */
export interface SchedulerNews {
  items: NewsItem[]
}

/** The scheduler's first sentence to the agent: it says what the text after it is. */
const OPENING = /^The scheduler (?:starts|continues) this .*$/m

/** A thread's head: `New on your pull request #2618 (<url>):`, `On issue #7 (<url>), closed, since your last turn began:`, `You are called on issue #7 (<url>), "Title":`. */
const THREAD = /^(?:New on|On|You are called on) (?:your )?(pull request|issue|discussion) #(\d+) \((\S+)\).*:$/

/** The head of the comments the agent was handed and has not cleared, said again once it ended. */
const REMINDER = 'On GitHub, you were handed these and have not cleared them:'

/**
 * What the agent is told after commits someone pushed, how it reviews them; after a call in a discussion, how it answers
 * there; and after words that do not call it, that they may not be for it. Its words are the agent's, not news.
 */
const FOR_THE_AGENT = ['Review the commits above on your own', 'Answer in the discussion, ', 'The words above that do not call you ']

const LOGIN = String.raw`([\w-]+(?:\[bot\])?)`
/** A new issue, as the reply check says it: `A new issue: #2628, "Title" (<url>), opened by @brillout, who can write to the project.`, then the comments its opener wrote in it, each as under a thread's head. */
const NEW_ISSUE = new RegExp(String.raw`^A new issue: #(\d+), "(.*)" \((\S+)\), opened by (?:@${LOGIN}|someone)(?:, .*)?\.$`)
/** What update-tickets' check says: `An issue changed: #2637, "Title" (<url>).`, `A pull request merged: #2650, "Title" (<url>), merged by @x.`, then `- It closes the ticket "Title" (tickets/<file>).` for each ticket it closes. */
const CHANGED = /^An issue changed: #(\d+), "(.*)" \((\S+)\)\.$/
const MERGED = new RegExp(String.raw`^A pull request merged: #(\d+), "(.*)" \((\S+)\)(?:, merged by @${LOGIN})?\.$`)
const CLOSES = /^- It closes the ticket "(.*)" \(tickets\/\S+\)\.$/
const WORDS = new RegExp(String.raw`^- @${LOGIN}(?:, who opened it,)? (commented|reviewed|requested changes|opened it) \((\S+)\):$`)
const LINE_COMMENT = new RegExp(String.raw`^- @${LOGIN} on (.+?) \((\S+)\):$`)
const PUSHED = new RegExp(String.raw`^- @${LOGIN} pushed ([0-9a-f]+) "(.*)" \((\S+)\)$`)
const CHECK = /^- The check "(.+)" failed \((.+)\)\.$/
const CHECKS = /^- The checks (.+) failed\.$/
const CONFLICT = /^- It conflicts with (.+), which moved since\.$/
/** A comment of the reminder, as its owed list has it on one line: `@x on #7: words (<url>)`, `@x on #7, a.ts line 3: …`, `@x reviewed #7: …`. */
const OWED = new RegExp(String.raw`^- @${LOGIN} (on|reviewed|requested changes on|opened) #\d+(?:, (.+?))?: `)

/** What a line comment's place says, `src/a.ts line 12`: the file by its name, and its line. */
function lineCommentPlace(where: string, url: string): NewsPlace {
  const [, path, line] = /^(.+?)(?: line (\d+))?$/.exec(where)!
  const file = path!.split('/').at(-1)!
  return { label: line !== undefined ? `${file}:${line}` : file, url, path: path! }
}

const threadLabel = (kind: string, number: string): string => `${kind === 'pull request' ? 'PR' : kind} #${number}`

/** A check by its name, a link to its page when it has one (GitHub may give none: `no link`). */
const check = (name: string, url: string): string => (/^https?:\/\//.test(url) ? `[${name.replace(/[[\]]/g, '\\$&')}](${url})` : `"${name}"`)

/**
 * The items of the scheduler's words, `text`: its thread heads, each with the items under it. Undefined when any of it
 * is not such an item, the agent's own lines after commits aside: the text is then shown as it was sent.
 */
export function newsItems(text: string): NewsItem[] | undefined {
  const items: NewsItem[] = []
  let thread: { label: string; url: string } | undefined
  let reminder = false
  // The words being read, line by line, until the next item.
  let words: string[] | undefined
  // In what the agent is told after commits, or after a discussion's call: no news until the next head.
  let skipping = false
  const close = (): void => {
    const last = items.at(-1)
    if (words !== undefined && last?.kind === 'words') last.body = words.join('\n').trim()
    words = undefined
  }
  for (const line of text.split('\n')) {
    const head = THREAD.exec(line)
    if (head) {
      close()
      ;[thread, reminder, skipping] = [{ label: threadLabel(head[1]!, head[2]!), url: head[3]! }, false, false]
      continue
    }
    if (line === REMINDER) {
      close()
      ;[thread, reminder, skipping] = [undefined, true, false]
      continue
    }
    if (skipping) continue
    const issue = NEW_ISSUE.exec(line)
    if (issue) {
      close()
      thread = { label: threadLabel('issue', issue[1]!), url: issue[3]! }
      items.push({ kind: 'issue', login: issue[4] ?? 'someone', place: thread, title: issue[2]! })
      continue
    }
    const changed = CHANGED.exec(line)
    const merged = MERGED.exec(line)
    if (changed || merged) {
      close()
      thread = undefined
      if (changed) items.push({ kind: 'changed', place: { label: `issue #${changed[1]}`, url: changed[3]! }, title: changed[2]! })
      if (merged) items.push({ kind: 'merged', ...(merged[4] !== undefined ? { login: merged[4] } : {}), place: { label: threadLabel('pull request', merged[1]!), url: merged[3]! }, title: merged[2]!, tickets: [] })
      continue
    }
    const closes = CLOSES.exec(line)
    const last = items.at(-1)
    if (closes && last?.kind === 'merged') {
      last.tickets.push(closes[1]!)
      continue
    }
    if (FOR_THE_AGENT.some(words => line.startsWith(words))) {
      close()
      skipping = true
      continue
    }
    const item = reminder ? owedItem(line) : thread !== undefined ? threadItem(line, thread) : undefined
    // What GitHub says of a thread in one message is one item: its lines go under the first.
    const github = item?.kind === 'github' ? items.find((one): one is Extract<NewsItem, { kind: 'github' }> => one.kind === 'github' && one.place.url === item.place.url) : undefined
    if (item?.kind === 'github' && github !== undefined) {
      close()
      github.lines.push(...item.lines)
      continue
    }
    if (item !== undefined) {
      close()
      items.push(item)
      // Owed words, on their line and any after it, are not kept.
      if (item.kind === 'words' || item.kind === 'owed') words = []
      continue
    }
    if (words !== undefined) words.push(line)
    else if (line.trim() !== '') return undefined
  }
  close()
  return items.length > 0 ? items : undefined
}

/** One item's head line under a thread's head. */
function threadItem(line: string, thread: { label: string; url: string }): NewsItem | undefined {
  const said = WORDS.exec(line)
  if (said) return { kind: 'words', login: said[1]!, did: said[2] === 'opened it' ? 'opened' : said[2]!, place: { label: thread.label, url: said[3]! }, body: '' }
  const onLine = LINE_COMMENT.exec(line)
  if (onLine) return { kind: 'words', login: onLine[1]!, did: 'commented on', place: lineCommentPlace(onLine[2]!, onLine[3]!), body: '' }
  const pushed = PUSHED.exec(line)
  if (pushed) return { kind: 'pushed', login: pushed[1]!, place: thread, sha: pushed[2]!, headline: pushed[3]!, url: pushed[4]! }
  const one = CHECK.exec(line)
  if (one) return { kind: 'github', place: thread, lines: [{ what: 'check', text: `The check ${check(one[1]!, one[2]!)} failed.` }] }
  const checks = CHECKS.exec(line)
  if (checks) return { kind: 'github', place: thread, lines: [{ what: 'check', text: `The checks ${checks[1]!.replace(/"([^"]+)" \(([^)]+)\)/g, (_, name: string, url: string) => check(name, url))} failed.` }] }
  const conflict = CONFLICT.exec(line)
  if (conflict) return { kind: 'github', place: thread, lines: [{ what: 'conflict', text: `It conflicts with ${conflict[1]}, which moved since.` }] }
  return undefined
}

/** A comment of the reminder, its words after it on the line. */
const owedItem = (line: string): NewsItem | undefined => (OWED.test(line) ? { kind: 'owed' } : undefined)

/** The line that ends a long print the scheduler cut after a whole line (`scheduled-agents`' `check.ts`): a list cut so misses its end. */
const CUT = /,?\n\(cut: the check printed .*\)$/

/** What the list a row's check printed is, by the row: said over its entries. */
const LISTS: Record<string, string> = {
  'plan-tickets': 'Tickets that need a plan',
  'triage quick': 'Quick wins and settled work to queue',
  'triage consensual': 'Consensual work to queue',
}

/** What the list of a row {@link LISTS} does not name is. */
const LISTED = 'Listed by its check'

/**
 * What a row's check printed, a JSON list of texts, as items: for work-queue, the queue's entry its session works;
 * for any other row, what the list is and its entries. Undefined when it reads as no list of texts.
 */
function listedItems(printed: string, row: string | undefined): NewsItem[] | undefined {
  const cut = CUT.test(printed)
  let value: unknown
  try {
    value = JSON.parse(cut ? printed.replace(CUT, ']') : printed)
  } catch {
    return undefined
  }
  if (!Array.isArray(value) || !value.every(entry => typeof entry === 'string')) return undefined
  const entries = (value as string[]).map(entry => entry.trim()).filter(entry => entry !== '')
  const cutField = cut ? { cut: true as const } : {}
  if (entries.length === 0) return undefined
  if (row === 'work-queue') return [{ kind: 'queued', entry: entries[0]!, more: entries.length - 1, ...cutField }]
  return [{ kind: 'listed', what: (row !== undefined ? LISTS[row] : undefined) ?? LISTED, entries, ...cutField }]
}

/**
 * What the scheduler's message `e` brought, as items, when it is the scheduler's and its text reads as such: a new session's by what its check found, a session it went on with by its
 * prompt, a working one by the message it was handed.
 */
export function schedulerNews(e: RunEvent): SchedulerNews | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered') || !fromScheduler(e)) return undefined
  const event = e.event
  const sent = event.type === 'steered' ? event.text : event.found !== undefined ? event.found : event.prompt
  const opening = OPENING.exec(sent)
  const printed = opening ? sent.slice(opening.index + opening[0].length) : sent
  const items = listedItems(printed, schedulerRow(e)) ?? newsItems(printed)
  return items !== undefined ? { items } : undefined
}

/**
 * What the row's check printed, that the scheduler's message `e` brought, as it was printed: after the scheduler's
 * opening, a new session's from what its check found, a session it went on with from its prompt, after the command; a
 * working one's, the message it was handed. None for a session started by its command alone. The page shows it as it
 * is when it reads as none of the items.
 */
export function schedulerPrinted(e: RunEvent): string | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered') || !fromScheduler(e)) return undefined
  const event = e.event
  const sent = event.type === 'steered' ? event.text : (event.found ?? event.prompt)
  const opening = OPENING.exec(sent)
  if (event.type === 'start' && opening === null) return undefined
  const printed = (opening ? sent.slice(opening.index + opening[0].length) : sent).trim()
  return printed !== '' ? printed : undefined
}

/**
 * The row of the automation whose message `e` is, its command without its slash and its word (`triage quick`): the
 * one that started or went on with it, or handed it the message. None for a message of no row.
 */
function schedulerRow(e: RunEvent): string | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered')) return undefined
  const by = e.event.by
  return by !== undefined && 'openagent' in by && by.openagent === 'scheduler' ? by.row : undefined
}

/**
 * The command of the automation whose message `e` is, without its slash (`reply`): what a session it started or went
 * on with was sent first; for one it handed a message while it worked, its row's, which is named after its command.
 * None for an automation kept on this machine, whose prompt is its own text.
 */
export function schedulerCommand(e: RunEvent): string | undefined {
  if (e.kind !== 'driver' || (e.event.type !== 'start' && e.event.type !== 'steered') || !fromScheduler(e)) return undefined
  if (e.event.type === 'start') return /^\/(\S+)/.exec(e.event.prompt)?.[1]
  const by = e.event.by
  return by !== undefined && 'openagent' in by && by.openagent === 'scheduler' ? by.row : undefined
}
