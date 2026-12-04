// How a tool call of the coding agent reads in the chat: a verb, then what it was done to
// ("Read AGENTS.md", "Ran pnpm test"), and how a run of calls sums up ("Ran 2 commands, edited
// README.md, used a tool"). A call's words are its coding agent's own (`RunAgent.calls`): each
// agent says how its calls read, and the chat reads those of the run's agent.

import { saidCall, type AgentCalls, type CallKind, type SaidCall } from '@openagt/hooks'
import { sumEdits, type ChangedFile, type FileEdit } from './turn-changes.js'

export interface ToolCall extends SaidCall {
  /** The files the call changed, when its coding agent said them: each once, its lines summed. */
  files?: ChangedFile[]
  /** The lines the call added and removed over all its files. */
  size?: LineCount
  /** The call failed, as what it gave back said (set by the caller, who has its output). */
  failed?: true
}

/** Lines added and removed. */
export interface LineCount {
  added: number
  removed: number
}

function sizeOf(files: readonly ChangedFile[]): LineCount {
  return { added: files.reduce((n, file) => n + file.added, 0), removed: files.reduce((n, file) => n + file.removed, 0) }
}

/**
 * One call as the chat says it, by the words of its coding agent (`calls`). A call whose coding
 * agent said the files it changed (`changed`) names them and their size: "Created" when it made
 * every one of them, "Updated" otherwise, as Claude Code on the web says them, whatever the tool
 * was called.
 */
export function toolCall(calls: AgentCalls | undefined, label: string, detail?: string, changed?: readonly FileEdit[]): ToolCall {
  const call: ToolCall = saidCall(calls, label, detail)
  if (changed !== undefined && changed.length > 0) {
    const files = sumEdits(changed)
    call.kind = 'edit'
    call.verb = files.every(file => file.created) ? 'Created' : 'Updated'
    call.target = files.map(file => file.name).join(', ')
    if (files.length === 1) call.path = files[0]!.path
    else delete call.path
    call.files = files
    call.size = sizeOf(files)
  }
  return call
}

/**
 * What the agent wrote about a call, said as its line in the chat says it: a command's description,
 * a subagent's task while it goes on; going on (`live`) in the present ("Finding all markdown
 * files"), else in the past ("Waited 10 seconds then listed files"). None where it wrote nothing.
 */
export function writtenWords(call: ToolCall, summary: string | undefined, live: boolean): string | undefined {
  const written = call.kind === 'command' ? summary : call.task && live ? (call.detail !== undefined ? doingOf(call.detail) : undefined) : undefined
  return written === undefined ? undefined : live ? (doingOf(written) ?? written) : (doneOf(written) ?? written)
}

/**
 * A call going on, in the words its live line in the chat says it by: what the agent wrote about it
 * ("Running the web tests"), else the verb and what it is done to ("Reading AGENTS.md").
 */
export function goingOnWords(calls: AgentCalls | undefined, step: { label: string; detail?: string | undefined; summary?: string | undefined }): string {
  const call = toolCall(calls, step.label, step.detail)
  return writtenWords(call, step.summary, true) ?? [call.doing, call.target].filter(Boolean).join(' ')
}

/** A run of calls in one line: its parts, and how much its edits changed. */
export interface CallsSummary {
  /** "Ran 2 commands", "edited README.md", "used a tool": grey words, the file in brighter ones. */
  parts: SummaryPart[]
  /** The lines the edits added and removed, when their coding agent said them. */
  size?: LineCount
}

export interface SummaryPart {
  /** The grey words: "Ran 2 commands", "created a file", "edited". */
  words: string
  /** The one file the edits changed, said by its name. */
  target?: string
}

const count = (n: number, one: string, many: string): string => (n === 1 ? one : `${n} ${many}`)

/**
 * A run of calls in one line, in Claude Code on the web's words: the commands it ran, the files it
 * read, that it searched the code or found files, the files it created and edited, and the tools it
 * used, each said where the agent first did it, with how much the edits changed — "Ran 3 commands, searched code, used a tool", "Read 2
 * files, searched code, found files", "Ran 3 commands, created a file, edited a file, used 2 tools
 * +69 −43". One file changed is said by its name ("edited README.md"). A skill, an MCP server's
 * tool and any other step are tools.
 */
export function callsSummary(calls: readonly ToolCall[]): CallsSummary {
  const of = (kind: CallKind) => calls.filter(call => call.kind === kind)
  // How many calls of a kind failed, said after its words: "read 2 files (1 failed)".
  const failed = (kind: CallKind) => {
    const n = of(kind).filter(call => call.failed).length
    return n > 0 ? ` (${n} failed)` : ''
  }
  const edits = of('edit')
  // A file read twice is one file read.
  const read = new Set(of('read').map((call, at) => call.detail ?? at)).size
  const parts: SummaryPart[] = []
  const summary: CallsSummary = { parts }
  // Where each part's first call stands in the run: the parts are said in the order they were done.
  const began = new Map<SummaryPart, number>()
  const say = (part: SummaryPart, ...kinds: CallKind[]): void => {
    parts.push(part)
    began.set(part, calls.findIndex(call => kinds.includes(call.kind)))
  }
  const commands = of('command').length
  if (commands > 0) say({ words: `ran ${count(commands, 'a command', 'commands')}${failed('command')}` }, 'command')
  if (read > 0) say({ words: `read ${count(read, 'a file', 'files')}${failed('read')}` }, 'read')
  if (of('search').length > 0) say({ words: `searched code${failed('search')}` }, 'search')
  if (of('find').length > 0) say({ words: `found files${failed('find')}` }, 'find')
  if (of('web').length > 0) say({ words: `searched the web${failed('web')}` }, 'web')
  if (edits.length > 0) {
    // A file a later call edited again is the same file: summed as a turn's are.
    const files = sumEdits(edits.flatMap(call => (call.files ?? []).map(file => ({ path: file.path, added: file.added, removed: file.removed, ...(file.created ? { created: true as const } : {}) }))))
    const created = files.filter(file => file.created).length
    if (files.length === 1) say({ words: created === 1 ? 'created' : 'edited', target: files[0]!.name }, 'edit')
    else if (files.length === 0) say({ words: `edited ${count(edits.length, 'a file', 'files')}` }, 'edit')
    else {
      if (created > 0) say({ words: `created ${count(created, 'a file', 'files')}` }, 'edit')
      if (files.length > created) say({ words: `edited ${count(files.length - created, 'a file', 'files')}` }, 'edit')
    }
    if (files.length > 0) summary.size = sizeOf(files)
  }
  const tools = of('skill').length + of('other').length
  const toolsFailed = [...of('skill'), ...of('other')].filter(call => call.failed).length
  if (tools > 0) say({ words: `used ${count(tools, 'a tool', 'tools')}${toolsFailed > 0 ? ` (${toolsFailed} failed)` : ''}` }, 'skill', 'other')
  parts.sort((a, b) => began.get(a)! - began.get(b)!)
  if (parts[0]) parts[0].words = parts[0].words.charAt(0).toUpperCase() + parts[0].words.slice(1)
  return summary
}

/** A run of calls in one line, as plain words: what the line says to a screen reader. */
export function summaryWords(summary: CallsSummary): string {
  return summary.parts.map(part => (part.target === undefined ? part.words : `${part.words} ${part.target}`)).join(', ')
}

/**
 * What the agent wrote about a call, said as going on: "Find all markdown files" becomes "Finding
 * all markdown files", "Summarize README" becomes "Summarizing README", as the live line of Claude
 * Code on the web says what is being done. Only words that open with a verb this knows are turned:
 * a description that opens with anything else ("README summary", "npm install") is not a command
 * to turn, and `undefined` leaves it as it was written.
 */
export function doingOf(words: string): string | undefined {
  const match = /^([A-Za-z][A-Za-z-]*)(.*)$/s.exec(words.trim())
  if (!match) return undefined
  const [, first, rest] = match as unknown as [string, string, string]
  const verb = first.toLowerCase()
  // Already going on: "Running tests".
  if (verb.endsWith('ing') && (VERBS.has(verb.slice(0, -3)) || VERBS.has(`${verb.slice(0, -3)}e`) || VERBS.has(verb.slice(0, -4)))) return words.trim()
  if (!VERBS.has(verb)) return undefined
  // A second thing done, after "and" or "then", goes on too: "Waiting 10 seconds then listing
  // files", "Adding a footer and renaming the heading". After a comma it is a list of things, and
  // Claude Code on the web leaves those as they were written ("Showing status, count files").
  const more = rest.replace(/\b(and|then)(\s+)([A-Za-z][A-Za-z-]*)/g, (whole, joint: string, space: string, next: string) => (VERBS.has(next.toLowerCase()) ? `${joint}${space}${ingOf(next)}` : whole))
  return ingOf(first) + more
}

/**
 * What the agent wrote about a call, said as done: "Wait 10 seconds then list files" becomes
 * "Waited 10 seconds then listed files", as Claude Code on the web's row says a call once it is
 * over. By the same rules as `doingOf`; words it does not know to turn are `undefined`.
 */
export function doneOf(words: string): string | undefined {
  const match = /^([A-Za-z][A-Za-z-]*)(.*)$/s.exec(words.trim())
  if (!match) return undefined
  const [, first, rest] = match as unknown as [string, string, string]
  const verb = stemOf(first.toLowerCase())
  if (verb === undefined) return undefined
  const more = rest.replace(/\b(and|then)(\s+)([A-Za-z][A-Za-z-]*)/g, (whole, joint: string, space: string, next: string) => {
    const stem = stemOf(next.toLowerCase())
    return stem !== undefined ? `${joint}${space}${asWritten(next, pastOf(stem))}` : whole
  })
  return asWritten(first, pastOf(verb)) + more
}

/** The verb a word is, as this knows it: "list", or "listing" said as going on. */
function stemOf(word: string): string | undefined {
  if (VERBS.has(word)) return word
  if (!word.endsWith('ing')) return undefined
  const stem = word.slice(0, -3)
  return [stem, `${stem}e`, stem.slice(0, -1), stem.endsWith('y') ? `${stem.slice(0, -1)}ie` : undefined].find(verb => verb !== undefined && VERBS.has(verb))
}

/** A verb this knows, in its past form. */
function pastOf(verb: string): string {
  const irregular = IRREGULAR[verb]
  if (irregular !== undefined) return irregular
  if (DOUBLED.has(verb)) return `${verb}${verb.at(-1)}ed`
  if (verb.endsWith('e')) return `${verb}d`
  if (/[^aeiou]y$/.test(verb)) return `${verb.slice(0, -1)}ied`
  return `${verb}ed`
}

/** The verbs whose past is a word of its own: "run", "ran". */
const IRREGULAR: Record<string, string> = {
  build: 'built', cut: 'cut', drive: 'drove', find: 'found', get: 'got', give: 'gave', hold: 'held', keep: 'kept', leave: 'left', make: 'made', put: 'put',
  read: 'read', rebuild: 'rebuilt', reread: 'reread', 're-read': 're-read', rerun: 'reran', reset: 'reset', rewrite: 'rewrote', run: 'ran',
  send: 'sent', set: 'set', sleep: 'slept', split: 'split', take: 'took', tell: 'told', write: 'wrote',
}

/** A word turned, its first letter as it was written. */
function asWritten(word: string, turned: string): string {
  return word[0] === word[0]!.toUpperCase() ? turned.charAt(0).toUpperCase() + turned.slice(1) : turned
}

/** A verb this knows, in its "-ing" form, its first letter as it was written. */
function ingOf(word: string): string {
  const verb = word.toLowerCase()
  const doing = DOUBLED.has(verb) ? verb + verb.at(-1) + 'ing' : verb.endsWith('ie') ? verb.slice(0, -2) + 'ying' : /[^aeioy]e$/.test(verb) ? verb.slice(0, -1) + 'ing' : verb + 'ing'
  return word[0] === word[0]!.toUpperCase() ? doing.charAt(0).toUpperCase() + doing.slice(1) : doing
}

/** The verbs a description of a call opens with, by what the agents wrote: each turned by the rules of `doingOf`. */
const VERBS = new Set(
  (
    'add analyze append apply archive audit build bump calculate call change check clean clear clone close collect commit compare compile compute ' +
    'configure confirm convert copy count create cut debug decode delete deploy describe detect diff disable display download draft drop dump echo ' +
    'edit enable encode ensure evaluate examine execute explore export extract fetch filter find fix format gather generate get grab grep identify ' +
    'import inspect install investigate kill launch lint list load locate log look make map measure merge migrate move open outline parse patch pick ' +
    'ping plan prepare preview print profile prune publish pull push query read rebase rebuild record refactor refresh reload remove rename render ' +
    'replace report rerun research reset resolve restart restore retry review revert rewrite run save scan search serve set show shorten sort split ' +
    'start stash stop study summarize survey sync tag test tidy trace translate trim try unzip update upgrade upload use validate verify view wait ' +
    'watch write zip adjust type sleep tail peek answer approve ask assign cancel claim comment drive give hand hold join keep label land leave link mark name note pause poll post ' +
    'probe queue reach recheck reply request reread re-read resume return send share stage switch take tell turn unstage walk wire'
  ).split(' '),
)

/** The verbs whose last letter is doubled before "-ing" and "-ed": "run", "running", "grep", "grepped". */
const DOUBLED = new Set(['commit', 'cut', 'debug', 'drop', 'format', 'get', 'grab', 'grep', 'log', 'map', 'plan', 'put', 'rerun', 'run', 'set', 'stop', 'tag', 'unzip', 'zip', 'scan', 'ship', 'skip', 'submit', 'trim'])
