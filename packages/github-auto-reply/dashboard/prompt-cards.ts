// reply's prompt as cards (`chat.promptCards`), from what its shell line printed (`../src/replies.ts` writes each line), a
// card each: who wrote, where, and their words, without what is written for the agent around them. A
// thread's head, `New on your pull request #2618 (<url>):`, then one item a line, `- @suleimansh commented (<url>):` and the
// comment's words under it; a thread's red checks, conflict and merge together, as GitHub's. Under `On GitHub, you were handed these
// and have not cleared them:`, the words an ended session is woken for, which it was handed before
// (`- @suleimansh on #2725: <words> (<url>)`), are owed, not news: no card, and a prompt of them alone says how many under
// it, no more, as the session's GitHub comments list names them. An output read as no such thing is shown as text.
import { GitHubMark } from '@openagt/ui/module'
import type { UiPrompt, UiPromptCard, UiPromptCardLine, UiPromptCards } from '@openagt/sessions/parts'

/** Where a thing is: a pull request, an issue or a discussion by its number, or a file and its line; its address, and a line comment's whole path. */
interface Place {
  label: string
  url: string
  path?: string
}

/** One thing reply's prompt brought, as its lines say it. */
type Thing =
  /** Someone's words: a comment, a review, a line comment, the text of an issue that calls the agent. */
  | { kind: 'comment'; login: string; did: string; place: Place; body: string }
  /** A new issue or discussion: who opened it, and its title. */
  | { kind: 'opened'; login: string; place: Place; title: string }
  /** Commits someone pushed to the agent's pull request. */
  | { kind: 'pushed'; login: string; place: Place; sha: string; headline: string; url: string }
  /** What GitHub says of a thread: its red checks, its conflict and its merge, one line each, on one card. */
  | { kind: 'github'; place: Place; lines: UiPromptCardLine[] }
  /** Words the agent was handed before and has not cleared: no card. */
  | { kind: 'owed' }

/** `text` as Markdown shows it word for word: its marks are no Markdown. */
const plain = (text: string): string => text.replace(/[\\`*_{}[\]<>#~|]/g, '\\$&').replace(/^(\s*)([-+>])/gm, '$1\\$2').replace(/^(\s*\d+)([.)])/gm, '$1\\$2')

/** Someone's picture on GitHub, by their login. */
const avatar = (login: string): string => `https://github.com/${login}.png?size=32`

/** A thing as the card the chat draws: who did what and where, then their words. */
function card(thing: Exclude<Thing, { kind: 'owed' }>): UiPromptCard {
  const { label, url, path } = thing.place
  const place = { label, url, ...(path !== undefined ? { hint: path } : {}) }
  if (thing.kind === 'github') return { icon: GitHubMark, heading: 'GitHub', place, lines: thing.lines }
  const who = { image: avatar(thing.login), place }
  if (thing.kind === 'comment') return { ...who, heading: `@${thing.login} ${thing.did}`, body: thing.body }
  if (thing.kind === 'opened') return { ...who, heading: `@${thing.login} opened`, body: plain(thing.title) }
  return { ...who, heading: `@${thing.login} pushed to`, body: `[${thing.sha}](${thing.url}) ${thing.headline}` }
}

/** A thread's head: `New on your pull request #2618 (<url>):`, `On issue #7 (<url>), closed, since your last turn began:`, `You are called on issue #7 (<url>), "Title":`. */
const THREAD = /^(?:New on|On|You are called on) (?:your )?(pull request|issue|discussion) #(\d+) \((\S+)\).*:$/

/** The head of the comments the agent was handed and has not cleared, said again once it ended. */
const REMINDER = 'On GitHub, you were handed these and have not cleared them:'

/**
 * What the agent is told once its pull request is merged, what it does now; after commits someone pushed, how it reviews them; after a call in a discussion, how it answers
 * there; and after words that do not call it, that they may not be for it. Its words are the agent's, not news.
 */
const FOR_THE_AGENT = ['Your pull request is merged: ', 'Review the commits above on your own', 'Answer in the discussion, ', 'The words above that do not call you ']

const LOGIN = String.raw`([\w-]+(?:\[bot\])?)`
/** A new issue, or a new discussion: `A new issue: #2628, "Title" (<url>), opened by @brillout, who can write to the project.`, then the comments its opener wrote in it, each as under a thread's head. */
const OPENED = new RegExp(String.raw`^A new (issue|discussion): #(\d+), "(.*)" \((\S+)\), opened by (?:@${LOGIN}|someone)(?:, .*)?\.$`)
const WORDS = new RegExp(String.raw`^- @${LOGIN}(?:, who opened it,)? (commented|reviewed|requested changes|opened it) \((\S+)\):$`)
const LINE_COMMENT = new RegExp(String.raw`^- @${LOGIN} on (.+?) \((\S+)\):$`)
const PUSHED = new RegExp(String.raw`^- @${LOGIN} pushed ([0-9a-f]+) "(.*)" \((\S+)\)$`)
const CHECK = /^- The check "(.+)" failed \((.+)\)\.$/
const CHECKS = /^- The checks (.+) failed\.$/
const CONFLICT = /^- It conflicts with (.+), which moved since\.$/
const MERGED = new RegExp(String.raw`^- (?:@${LOGIN} merged it|It was merged)\.$`)
/** A comment of the reminder, as its owed list has it on one line: `@x on #7: words (<url>)`, `@x on #7, a.ts line 3: …`, `@x reviewed #7: …`. */
const OWED = new RegExp(String.raw`^- @${LOGIN} (on|reviewed|requested changes on|opened) #\d+(?:, (.+?))?: `)

/** What a line comment's place says, `src/a.ts line 12`: the file by its name, and its line. */
function lineCommentPlace(where: string, url: string): Place {
  const [, path, line] = /^(.+?)(?: line (\d+))?$/.exec(where)!
  const file = path!.split('/').at(-1)!
  return { label: line !== undefined ? `${file}:${line}` : file, url, path: path! }
}

const threadLabel = (kind: string, number: string): string => `${kind === 'pull request' ? 'PR' : kind} #${number}`

/** A check by its name, a link to its page when it has one (GitHub may give none: `no link`). */
const check = (name: string, url: string): string => (/^https?:\/\//.test(url) ? `[${name.replace(/[[\]]/g, '\\$&')}](${url})` : `"${name}"`)

/**
 * The reply automation's prompt as cards: its thread heads, each with the cards under it, and the new issues and discussions; one of owed
 * words alone has no card, and says how many are owed. Undefined for another prompt, or when any of it is not such a
 * thing, the agent's own lines after commits aside: the prompt then shows as text.
 */
export function replyCards({ text: printed, automation }: UiPrompt): UiPromptCards | undefined {
  if (automation?.split(' ')[0] !== 'reply') return undefined
  const items: Thing[] = []
  let thread: Place | undefined
  let reminder = false
  // The words being read, line by line, until the next item.
  let words: string[] | undefined
  // In what the agent is told after a merge, commits, or a discussion's call: no news until the next head.
  let skipping = false
  const close = (): void => {
    const last = items.at(-1)
    if (words !== undefined && last?.kind === 'comment') last.body = words.join('\n').trim()
    words = undefined
  }
  for (const line of printed.split('\n')) {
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
    const opened = OPENED.exec(line)
    if (opened) {
      close()
      thread = { label: threadLabel(opened[1]!, opened[2]!), url: opened[4]! }
      items.push({ kind: 'opened', login: opened[5] ?? 'someone', place: thread, title: opened[3]! })
      continue
    }
    if (FOR_THE_AGENT.some(said => line.startsWith(said))) {
      close()
      skipping = true
      continue
    }
    const item = reminder ? owedItem(line) : thread !== undefined ? threadItem(line, thread) : undefined
    // What GitHub says of a thread in one message is one item: its lines go under the first.
    const github = item?.kind === 'github' ? items.find((one): one is Extract<Thing, { kind: 'github' }> => one.kind === 'github' && one.place.url === item.place.url) : undefined
    if (item?.kind === 'github' && github !== undefined) {
      close()
      github.lines.push(...item.lines)
      continue
    }
    if (item !== undefined) {
      close()
      items.push(item)
      // Owed words, on their line and any after it, are not kept.
      if (item.kind === 'comment' || item.kind === 'owed') words = []
      continue
    }
    if (words !== undefined) words.push(line)
    else if (line.trim() !== '') return undefined
  }
  close()
  if (items.length === 0) return undefined
  const cards = items.filter(item => item.kind !== 'owed').map(card)
  const owed = items.length - cards.length
  return { cards, ...(cards.length === 0 ? { did: `reminded about ${owed === 1 ? 'a comment' : `${owed} comments`} not answered yet` } : {}) }
}

/** One item's head line under a thread's head. */
function threadItem(line: string, thread: Place): Thing | undefined {
  const said = WORDS.exec(line)
  if (said) return { kind: 'comment', login: said[1]!, did: said[2] === 'opened it' ? 'opened' : said[2]!, place: { label: thread.label, url: said[3]! }, body: '' }
  const onLine = LINE_COMMENT.exec(line)
  if (onLine) return { kind: 'comment', login: onLine[1]!, did: 'commented on', place: lineCommentPlace(onLine[2]!, onLine[3]!), body: '' }
  const pushed = PUSHED.exec(line)
  if (pushed) return { kind: 'pushed', login: pushed[1]!, place: thread, sha: pushed[2]!, headline: pushed[3]!, url: pushed[4]! }
  const one = CHECK.exec(line)
  if (one) return { kind: 'github', place: thread, lines: [{ mark: 'danger', text: `The check ${check(one[1]!, one[2]!)} failed.` }] }
  const checks = CHECKS.exec(line)
  if (checks) return { kind: 'github', place: thread, lines: [{ mark: 'danger', text: `The checks ${checks[1]!.replace(/"([^"]+)" \(([^)]+)\)/g, (_, name: string, url: string) => check(name, url))} failed.` }] }
  const conflict = CONFLICT.exec(line)
  if (conflict) return { kind: 'github', place: thread, lines: [{ mark: 'warning', text: `It conflicts with ${conflict[1]}, which has new commits.` }] }
  const merged = MERGED.exec(line)
  if (merged) return { kind: 'github', place: thread, lines: [{ text: merged[1] !== undefined ? `@${merged[1]} merged it.` : 'It was merged.' }] }
  return undefined
}

/** A comment of the reminder, its words after it on the line. */
const owedItem = (line: string): Thing | undefined => (OWED.test(line) ? { kind: 'owed' } : undefined)
