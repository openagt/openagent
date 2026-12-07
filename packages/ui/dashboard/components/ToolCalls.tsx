import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { CallDetails } from '../lib/call-details.js'
import type { AgentCalls, BackgroundTask, CallKind, KeptImage } from '@openagt/hooks'
import { Brain, ChevronRight, Eye, Globe, Hammer, Search, SquarePen, Terminal, Wrench, Zap, type LucideIcon } from 'lucide-react'
import { callsSummary, summaryWords, toolCall, writtenWords, type ToolCall } from '../lib/tool-calls.js'
import { usePreferences } from '../lib/preferences.js'
import { inCheckout, type ChangedFile, type FileEdit } from '../lib/file-edits.js'
import { PathCut } from './MiddleCut.js'
import { LinesPill } from './LinesPill.js'
import { cn } from '../lib/utils.js'
import { formatClock, formatElapsed } from '../lib/format-date.js'
import { Markdown } from './Markdown.js'
import { CopyButton } from './ui/copy-button.js'
import { ColouredLines, languageOf, Pieces, useHighlightedIn, type Piece } from '../lib/highlight.js'
import { useImageStore } from '../lib/box-images.js'
import { ImageViewer } from './ImageTiles.js'

/**
 * What a file named in a step does on a click: opens the pane that shows the run's files, on it.
 * Given by the agent's page when a module of its project has such a pane; without it the name is text.
 */
export const OpenFile = createContext<((path: string) => void) | undefined>(undefined)

/**
 * Where the run's checkout is on disk, given by the page of its run: a step says a file in it by its
 * path inside it (`src/app.ts`), as the project names it, and any other file by its whole path.
 */
export const Checkout = createContext<string | undefined>(undefined)

/**
 * What an opened edit's "Open diff" does: opens the pane that lists the run's changes, on that file.
 * Given by the agent's page when a module of its project has such a pane; without it there is no press.
 */
export const OpenChange = createContext<((path: string) => void) | undefined>(undefined)

/**
 * How the run's coding agent says its calls (`RunAgent.calls`), given by the page of its run: what
 * the chat words every call with. Without it, a call is said by its label.
 */
export const RunCalls = createContext<AgentCalls | undefined>(undefined)

/** What a tool call gave back: what it printed, cut by the driver, whether it failed, and the files it changed. */
export interface CallOutput {
  text: string
  /** The page was sent the output without what it printed: the opened row reads it (`call-details.ts`). */
  held?: true
  failed?: true
  /** The person stopped the agent in this call: it did not fail. */
  stopped?: true
  exitCode?: number
  changed?: readonly FileEdit[]
  /** The images the call gave back to the agent or made, as the run's log kept them. */
  images?: readonly KeptImage[]
}

/**
 * A tool call: its name, what it was given on one line (`detail`) and whole (`whole`), the coding
 * agent's own few words for it (`summary`), what it gave back.
 */
export interface Call {
  label: string
  detail?: string
  whole?: string
  summary?: string
  id?: string
  output?: CallOutput
  /** The page was sent the call without `whole`: the opened row reads it. */
  held?: true
  /** When it was made. */
  at?: string
}

/** One step of the coding agent between two messages: a tool call, or what it thought. */
export type ToolStep = ({ type: 'action' } & Call) | { type: 'thought'; text: string; at?: string }

// How long ago `since` was, counted up every second: "9s", then "1m 5s".
export function Seconds({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])
  const ms = now - Date.parse(since)
  // The first seconds say nothing: "0s", "1s" and then "2s" is a line that has just begun, said as a count.
  if (ms < 2000) return null
  return <span className="shrink-0 tabular-nums">{formatElapsed(ms)}</span>
}

// Three dots moving in a wave: the agent is at it.
export function Dots() {
  return (
    <span className="dot-wave shrink-0" aria-hidden>
      <span />
      <span />
      <span />
    </span>
  )
}

// The small mark in front of a step, as T3 Code's rows have one: what kind of step it is, read
// before its words.
const KIND_ICONS: Record<CallKind, LucideIcon> = { command: Terminal, read: Eye, edit: SquarePen, search: Search, find: Search, web: Globe, skill: Zap, other: Wrench }

// The mark has a column of its own, the words start after it, as T3 Code's rows are laid out; a step that failed has it in a dim red, and says so to a screen reader by its row's name.
export function StepIcon({ icon: Icon, failed = false }: { icon: LucideIcon; failed?: boolean }) {
  return <Icon aria-hidden className={cn('mr-1 ml-0.5 size-4 shrink-0', failed ? 'text-danger opacity-30' : 'opacity-70')} />
}

/** A thought's opening line, for the one row the panel gives it: its first sentence, cut short. */
function firstWords(text: string): string {
  const line = text.trim().split('\n').find(part => part.trim() !== '')?.trim() ?? 'Thought'
  return line.length > 90 ? `${line.slice(0, 90).trimEnd()}…` : line
}

/** A command with a here-document in it (`cat > a.py <<'EOF'`). */
const HERE_DOCUMENT = /<<-?\s*['"]?\w/

// What an opened call shows, in the page's code font: what it was given scrolls, as does what it
// printed, once taller than their limit.
const CODE = 'max-h-80 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] font-mono chat-detail'
// Where an opened call's detail sits under its row, as T3 Code's: a step in from the row's mark.
const DETAIL = 'mt-0.5 mb-3 ml-0.5 flex flex-col gap-1.5'

// One tool call: the verb in grey, what it was done to in dark, on one line. A command the coding
// agent said in a few words of its own reads as those words ("List project files"), the command
// itself one click further. With a detail or an output it opens, on a click: the detail whole in a
// box (a command with "$" in front) and, under it, what the call printed, in a box that scrolls; a
// call that failed has a red mark, and opened, its exit code when it has one.
function CallLine(call: Call) {
  const [open, setOpen] = useState(false)
  const openFile = useContext(OpenFile)
  const { words, label, opens, kind } = callWords(call, useContext(RunCalls), openFile, useContext(Checkout))
  const icon = <StepIcon icon={KIND_ICONS[kind]} failed={call.output?.failed === true} />
  if (!opens) return <div className="flex min-w-0 items-center gap-1.5">{icon}{words}</div>
  return (
    <div className="min-w-0">
      {/* Under the pointer and opened, the row says when the step was made. */}
      <Opens open={open} label={label} onToggle={() => setOpen(o => !o)} end={call.at !== undefined ? <span className="hidden shrink-0 text-xs tabular-nums group-focus-within/step:inline group-hover/step:inline">{formatClock(call.at)}</span> : true} className="group/step gap-1.5 hover:text-foreground">
        {icon}
        {words}
      </Opens>
      {open && <CallDetail {...call} />}
    </div>
  )
}

/**
 * A line that opens on a click anywhere on it, its caret the button a keyboard opens it with, so
 * a button inside its words, a file's name, is a button of its own: a name opens the file, the
 * rest of the line opens the step, as Claude Code on the web's rows do.
 */
function Opens({ open, label, onToggle, end = false, className, children }: { open: boolean; label: string; onToggle: () => void; /** A row of a list of steps: its arrow stands at the row's end, as T3 Code's, after what is given here. */ end?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div onClick={onToggle} className={cn('flex min-w-0 cursor-pointer items-center text-left select-none', className)}>
      {children}
      {end ? (
        <>
          {end !== true && <span className="ml-auto flex shrink-0 items-center pl-2">{end}</span>}
          <button type="button" aria-expanded={open} aria-label={label} className={cn('flex shrink-0 items-center self-stretch rounded-sm pl-2', end === true && 'ml-auto')}>
            <ChevronRight aria-hidden className={cn('size-3 opacity-70 transition-transform', open && 'rotate-90')} />
          </button>
        </>
      ) : (
        // The line of a group has no arrow, as T3 Code's has none: its button is the keyboard's and a screen reader's.
        <button type="button" aria-expanded={open} aria-label={label} className="w-0 shrink-0 self-stretch overflow-hidden rounded-sm focus-visible:w-1" />
      )}
    </div>
  )
}

/** A file's name in a step's words: a click opens the file in the pane beside the chat, and opens nothing else. */
function FileName({ name, path, openFile }: { name: string; path: string; openFile: (path: string) => void }) {
  return (
    <button
      type="button"
      title={`Open ${path}`}
      onClick={event => {
        event.stopPropagation()
        openFile(path)
      }}
      className="min-w-0 truncate rounded-sm text-foreground hover:underline hover:underline-offset-2"
    >
      {name}
    </button>
  )
}

/**
 * A call's words on its line, once it is done: what the agent wrote about it, else the verb and
 * what it was done to, with the lines its edits changed. A read says its file by its path in the
 * run's `checkout`, else whole, its folders cut before its name. `opens` when there is more to see on a click.
 */
function callWords({ label, detail, whole, summary, output, held }: Call, calls: AgentCalls | undefined, openFile?: (path: string) => void, checkout?: string): { words: ReactNode; label: string; opens: boolean; kind: CallKind } {
  const call = toolCall(calls, label, detail, output?.changed)
  // What the agent wrote about the call, said as done ("Waited 10 seconds then listed files"): a command's description.
  const said = writtenWords(call, summary, false)
  const changed = call.kind === 'edit' && call.files !== undefined ? `Changed ${call.files.length} ${call.files.length === 1 ? 'file' : 'files'}` : undefined
  const named = said ?? changed ?? [call.verb, call.target].filter(Boolean).join(' ')
  const words = (
    <>
      {/* A command that ran is the command itself, in the row's own font, as T3 Code's rows say one; the
          agent's few words for it are the pointer's to read. One that writes a file inline (a
          here-document) is lines of that file, no command to read: it keeps its words. */}
      {call.kind === 'command' && detail !== undefined && !HERE_DOCUMENT.test(detail) ? (
        <span title={named} className="min-w-0 truncate">{detail}</span>
      ) : said !== undefined ? (
        <span className="truncate">{said}</span>
      ) : changed !== undefined ? (
        // A change is its count, as T3 Code says one; the files are one click further.
        <span className="truncate">{changed}</span>
      ) : call.kind === 'read' && call.path !== undefined ? (
        <span className="flex min-w-0">
          <span className="shrink-0 whitespace-pre">{call.verb} </span>
          <span title={inCheckout(call.path, checkout)} className="flex min-w-0">
            <PathCut path={inCheckout(call.path, checkout)} />
          </span>
        </span>
      ) : (
        <>
          <span className="shrink-0">{call.verb}</span>
          {call.target !== undefined &&
            (call.path !== undefined && openFile ? (
              <FileName name={call.target} path={call.path} openFile={openFile} />
            ) : (
              <span className={cn('truncate', !call.plain && 'text-foreground')}>{call.target}</span>
            ))}
        </>
      )}
      {output?.stopped && <span className="shrink-0 opacity-70">Stopped</span>}
    </>
  )
  return { words, label: output?.failed ? `${named}, failed` : output?.stopped ? `${named}, stopped` : named, opens: (whole ?? call.detail) !== undefined || output !== undefined || held === true, kind: call.kind }
}

/**
 * What a call was given and what it gave back, opened under its line, as T3 Code opens one: no
 * box and no name of the tool, the row above says it. What it was given (a command in the chat's
 * code colours, with a button to copy it while the pointer is on it), and under it what the call
 * printed, grey; a call that failed says its exit code when it has one.
 */
function CallDetail(sent: Call) {
  const { call: { label, detail, whole, output }, reading, failed } = useWholeCall(sent)
  const call = toolCall(useContext(RunCalls), label, detail, output?.changed)
  const read = call.kind === 'read' && call.path !== undefined && output !== undefined && !reading ? fileLines(output.text) : undefined
  if (read) return <ReadDetail path={call.path!} read={read} />
  if (call.kind === 'edit' && call.files !== undefined && !output?.failed) return <EditDetail files={call.files} />
  return (
    <GivenDetail call={call} whole={whole} output={output}>
      {reading && (
        <div role="status" aria-label="Loading the output" className="flex h-5 items-center">
          <Dots />
        </div>
      )}
      {failed && <div className="text-xs text-danger">Could not load what it printed.</div>}
    </GivenDetail>
  )
}

/**
 * A call with what the page was not sent of it (what it was given, whole, and what it printed),
 * read now that its row is open; `reading` until it is in. A call still going on is read again
 * when its output comes.
 */
function useWholeCall(call: Call): { call: Call; reading: boolean; failed: boolean } {
  const read = useContext(CallDetails)
  const { id } = call
  const answered = call.output !== undefined
  const held = id !== undefined && read !== undefined && (call.held === true || call.output?.held === true)
  const [got, setGot] = useState<{ id: string; answered: boolean; whole?: string; output?: string; failed?: true }>()
  useEffect(() => {
    if (!held || id === undefined || read === undefined) return
    let gone = false
    read(id, answered).then(
      detail => void (gone || setGot({ id, answered, ...detail })),
      () => void (gone || setGot({ id, answered, failed: true })),
    )
    return () => void (gone = true)
  }, [held, read, id, answered])
  if (!held) return { call, reading: false, failed: false }
  const mine = got?.id === id && got.answered === answered ? got : undefined
  const whole = call.whole ?? mine?.whole
  const output = call.output && (call.output.held ? { ...call.output, text: mine?.output ?? '' } : call.output)
  return { call: { ...call, ...(whole !== undefined ? { whole } : {}), ...(output ? { output } : {}) }, reading: mine === undefined, failed: mine?.failed === true }
}

/** A file's lines as a read gave them back, each after its number ("12\t…"), and what came after them. */
interface FileLines {
  lines: { number: number; text: string }[]
  rest: string
}

/**
 * The numbered lines a read gave back, from the first: a coding agent's read may say each as its
 * number, a tab and the line ("1\t<!DOCTYPE html>"), an empty line as its number alone. A text that
 * does not open with them is no file's lines.
 */
function fileLines(text: string): FileLines | undefined {
  const all = text.split('\n')
  const lines: FileLines['lines'] = []
  let at = 0
  for (; at < all.length; at++) {
    const line = /^\s*(\d+)(?:\t|→|$)(.*)$/.exec(all[at]!)
    if (!line || (lines.length > 0 && Number(line[1]) !== lines.at(-1)!.number + 1)) break
    lines.push({ number: Number(line[1]), text: line[2]! })
  }
  if (lines.length === 0) return undefined
  // The empty line after a file's last newline is no line of it.
  if (lines.length > 1 && lines.at(-1)!.text === '' && at === all.length) lines.pop()
  return { lines, rest: all.slice(at).join('\n').trim() }
}

/**
 * A read, opened: the file's path on a line of its own, grey, as T3 Code's (a click opens the
 * file beside the chat), and under it the lines it read, numbered and in the chat's code colours,
 * scrolling once taller than their limit.
 */
function ReadDetail({ path, read }: { path: string; read: FileLines }) {
  const openFile = useContext(OpenFile)
  const coloured = useHighlightedIn(read.lines.map(line => line.text).join('\n'), languageOf(path))
  // The widest number, and the room after it.
  const width = `${String(read.lines.at(-1)!.number).length}ch`
  return (
    <div className={DETAIL}>
      <FilePath path={path} className="text-muted-foreground" />
      <div aria-label="File" className="max-h-80 overflow-auto font-mono chat-detail">
        {read.lines.map((line, i) => (
          <div key={line.number} className="flex w-max min-w-full whitespace-pre text-foreground">
            <span className="shrink-0 select-none pr-4 text-right tabular-nums text-faint-foreground" style={{ width: `calc(${width} + 1rem)` }}>
              {line.number}
            </span>
            <span className="pr-3">{coloured?.[i] ? <ColouredLine pieces={coloured[i]} /> : line.text || ' '}</span>
          </div>
        ))}
      </div>
      {read.rest !== '' && <pre className={cn(CODE, 'text-muted-foreground')}>{read.rest}</pre>}
    </div>
  )
}

/**
 * A file's path on a line of its own, in the detail's code font: inside the run's checkout, the path
 * there (`src/app.ts`); else the whole path. Too long for its line, its folders are cut first, then
 * the middle of its name, so the name's ending stays. A click opens the file beside the chat.
 */
function FilePath({ path, className }: { path: string; className?: string }) {
  const openFile = useContext(OpenFile)
  const shown = inCheckout(path, useContext(Checkout))
  const look = cn('flex min-w-0 text-left font-mono chat-detail', className)
  return openFile ? (
    <button type="button" title={`Open ${shown}`} onClick={() => openFile(path)} className={cn(look, 'hover:underline hover:underline-offset-2')}>
      <PathCut path={shown} />
    </button>
  ) : (
    <div title={shown} className={look}>
      <PathCut path={shown} />
    </div>
  )
}

/**
 * A change, opened as T3 Code opens one: each file it changed by its path, with the lines it added
 * and removed, and "Open diff", which opens the session's changes beside the chat on its (first) file.
 */
function EditDetail({ files }: { files: readonly ChangedFile[] }) {
  const openChange = useContext(OpenChange)
  const checkout = useContext(Checkout)
  return (
    <div className={cn(DETAIL, 'gap-1')}>
      {files.map(file => (
        <div key={file.path} className="flex min-w-0 items-center gap-2">
          <FilePath path={file.path} className="text-foreground" />
          <LinesPill added={file.added} removed={file.removed} />
        </div>
      ))}
      {openChange && files.length > 0 && (
        <button type="button" onClick={() => openChange(inCheckout(files[0]!.path, checkout))} className="mt-0.5 flex h-6 w-fit items-center rounded-md border border-input bg-foreground/4 px-[7px] text-xs font-medium text-foreground hover:bg-foreground/8">
          Open diff
        </button>
      )}
    </div>
  )
}

function ColouredLine({ pieces }: { pieces: Piece[] }) {
  return pieces.length === 0 ? ' ' : <Pieces pieces={pieces} />
}

/** What any other call was given, and what it printed. */
function GivenDetail({ call, whole, output, children }: { call: ToolCall; whole: string | undefined; output: CallOutput | undefined; children?: ReactNode }) {
  const given = whole ?? call.detail
  const command = call.kind === 'command' && given !== undefined
  const coloured = useHighlightedIn(command ? given : '', command ? 'shellscript' : undefined)
  return (
    <div className={DETAIL}>
      {given !== undefined && (
        <div className="group/given relative">
          <pre aria-label={command ? 'Command' : 'Detail'} className={cn(CODE, 'pr-10 text-foreground')}>
            {coloured ? <ColouredLines lines={coloured} /> : given}
          </pre>
          <CopyButton text={given} label={command ? 'Copy the command' : 'Copy'} className="absolute top-0 right-0 opacity-0 group-hover/given:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100" />
        </div>
      )}
      {output !== undefined && output.text !== '' && (
        <pre aria-label="Output" className={cn(CODE, 'text-muted-foreground')}>
          {output.text}
        </pre>
      )}
      {children}
      {/* That it failed is its row's red mark; here, the exit code when it has one. */}
      {output?.failed && output.exitCode !== undefined && <div className="text-xs text-danger">Exit code {output.exitCode}</div>}
    </div>
  )
}

/** The small filled arrow at the end of a line that opens, turned down when it is open, as Claude Code on the web's. */
export function Caret({ open = false }: { open?: boolean }) {
  return (
    <svg viewBox="0 0 6 8" aria-hidden className={cn('h-1.5 w-[4.5px] shrink-0 fill-current opacity-70 transition-transform', open && 'rotate-90')}>
      <path d="M0 0L6 4L0 8Z" />
    </svg>
  )
}

// What the agent thought between two calls: a step among the others of its run, for a person who
// asked to see those; thoughts with no call are rows of their own.
// The line is the thought's own first words rather than the word "Thought", which said nothing and
// made half the panel's rows read the same; the thought whole is one click further.
// Opened, its row says "Thought" and when, and the thought is whole under it, as T3 Code's.
function ThoughtLine({ text, at }: { text: string; at?: string | undefined }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="min-w-0">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label="Thought" className="group/thought flex min-h-6 w-full min-w-0 items-center gap-1.5 text-left hover:text-foreground">
        <StepIcon icon={Brain} />
        {/* Room for the slant of its last letter, which `truncate` would clip. */}
        <span className="truncate">{open ? 'Thought' : firstWords(text)}</span>
        <span className="ml-auto flex shrink-0 items-center gap-2 pl-2">
          {at !== undefined && <span className="hidden text-xs tabular-nums group-hover/thought:inline group-focus-visible/thought:inline">{formatClock(at)}</span>}
          <ChevronRight aria-hidden className={cn('size-3 opacity-70 transition-transform', open && 'rotate-90')} />
        </span>
      </button>
      {open && (
        <div className="mt-1 mb-2 pl-6.5 text-foreground">
          <Markdown text={text} look="compact" />
        </div>
      )}
    </div>
  )
}

/** The command a line of shell runs first, past what it only sets and where it goes: `printf` of `D=$(mktemp -d) && printf …`. */
export function commandName(command: string): string | undefined {
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    // What it sets first, a value in `$(…)` or in quotes whole: `d=$(mktemp -d)` sets and runs nothing to name.
    const word = part.trim().replace(/^(\w+=(\$\([^)]*\)|"[^"]*"|'[^']*'|\S*)\s*)+/, '').split(/\s+/)[0]
    if (word === undefined || word === '') continue
    if (word !== 'cd') return word
  }
  return undefined
}

// The last row of the chat while the agent works, as T3 Code has one, always there: "Thinking"
// with its mark while no step is going on (it thinks, it starts, its reply is coming), a band of
// light passing over the row; and the step going on, its kind's mark and what it is ("Running
// grep", "Read notes.md"), light passing through its words. No dots and no seconds: the line
// under the prompt counts the turn. A step going on opens, on a click, to what it was given and
// what it has printed so far. `label` says something else in its place: the session being set up.
export function LiveRow({ call, label }: { call?: Call | undefined; label?: string | undefined }) {
  const [open, setOpen] = useState(false)
  const said = toolCall(useContext(RunCalls), call?.label ?? '', call?.detail, call?.output?.changed)
  const words =
    label ?? (call === undefined ? 'Thinking' : said.kind === 'command' ? `Running ${(call.detail !== undefined ? commandName(call.detail) : undefined) ?? 'a command'}` : said.kind === 'edit' && said.target !== undefined ? said.target : [said.verb, said.target].filter(Boolean).join(' '))
  const row = (lit: boolean) => (
    <span className="flex min-h-6 min-w-0 items-center gap-1.5 py-0.5">
      <Icon aria-hidden className={cn('mr-1 ml-0.5 size-4 shrink-0', !lit && 'opacity-70')} />
      <span className={cn('min-w-0 truncate', call !== undefined && 'live-shine')}>{words}</span>
    </span>
  )
  const Icon = call === undefined ? Brain : KIND_ICONS[said.kind]
  if (call === undefined) {
    return (
      <div role="status" className="relative w-fit max-w-full min-w-0 overflow-hidden rounded-md font-sans text-sm leading-relaxed text-muted-foreground">
        {row(false)}
        {/* The same row in the page's own colour, seen only where the band of light is. */}
        <span aria-hidden className="live-focus pointer-events-none absolute inset-0 text-foreground select-none">
          {row(true)}
        </span>
      </div>
    )
  }
  return (
    <div className="min-w-0 flex-1 font-sans text-sm leading-relaxed text-muted-foreground">
      <button type="button" role="status" aria-expanded={open} onClick={() => setOpen(o => !o)} className="flex w-fit max-w-full min-w-0 cursor-pointer rounded-md text-left">
        {row(false)}
      </button>
      {open && <CallDetail {...call} />}
    </div>
  )
}

// The last line of the chat while the agent is idle, waiting on work it runs in the background: a
// test run it left going, a server it started. What it waits on, and how long that has run, so a
// long wait reads as a wait and never as an agent that is stuck. Several: the oldest, and how many more.
export function BackgroundLine({ tasks }: { tasks: readonly BackgroundTask[] }) {
  const oldest = tasks.reduce((first, task) => (Date.parse(task.since) < Date.parse(first.since) ? task : first))
  const commands = tasks.every(task => task.command !== undefined)
  const kind = commands ? 'command' : 'task'
  const what = tasks.length === 1 ? `a background ${kind}` : `${tasks.length} background ${kind}s`
  return (
    <div role="status" className="relative flex min-h-6 min-w-0 flex-1 items-center gap-1.5 py-0.5 font-sans text-sm text-muted-foreground">
      <StepIcon icon={Terminal} />
      <span className="live-shine shrink-0">Waiting on {what}:</span>
      <code className="min-w-0 truncate font-mono text-chat-code text-foreground" title={tasks.map(task => task.command ?? task.description ?? task.id).join('\n')}>
        {oldest.command ?? oldest.description ?? oldest.id}
      </code>
      {tasks.length > 1 && <span className="shrink-0">and {tasks.length - 1} more</span>}
      <Seconds since={oldest.since} />
    </div>
  )
}

// The agent's steps between two messages, as T3 Code draws them: one grey line counting them by
// kind ("Ran 2 commands and changed 3 files"), with no arrow, saying when its last step was taken
// while the pointer is on it, and opening to a row per step, each row opening further. What the agent thought between
// two steps is a row among them, where it was thought, for a person who asked to see those. A lone
// call is its own line ("Read AGENTS.md"), opening to its detail; a lone thought is its own line too.
// The step going on now is no part of it: the chat's last row says it (`LiveRow`).
export function ToolCalls({ steps }: { steps: readonly ToolStep[] }) {
  const [open, setOpen] = useState(false)
  const openFile = useContext(OpenFile)
  const agentCalls = useContext(RunCalls)
  const checkout = useContext(Checkout)
  const thinking = usePreferences().showThinking !== false
  const shown = thinking ? steps : steps.filter(step => step.type === 'action')
  const calls = steps.filter(step => step.type === 'action')
  const pictures = useStepImages(stepsImages(calls))
  if (shown.length === 0) return null
  if (calls.length === 0 || (shown.length === 1 && shown[0]!.type === 'thought')) {
    return (
      <div className="flex min-w-0 flex-1 flex-col font-sans text-sm text-muted-foreground">
        {shown.map((step, at) => step.type === 'thought' && <ThoughtLine key={at} text={step.text} at={step.at} />)}
      </div>
    )
  }
  const summary = callsSummary(calls.map(call => toolCall(agentCalls, call.label, call.detail, call.output?.changed)))
  const only = shown.length === 1 && shown[0]!.type === 'action' ? shown[0] : undefined
  const one = only ? callWords(only, agentCalls, openFile, checkout) : undefined
  const words = one?.label ?? summaryWords(summary)
  const head = one ? one.words : <span className="min-w-0 truncate text-left">{words}</span>
  const opens = one ? one.opens : true
  const groupAt = [...shown].reverse().find(step => step.at !== undefined)?.at
  // The line's mark: a lone call's own, the kind's when the steps are all of one kind, else a tool.
  const kinds = new Set(calls.map(call => toolCall(agentCalls, call.label, call.detail, call.output?.changed).kind))
  const mark = <StepIcon icon={one ? KIND_ICONS[one.kind] : kinds.size === 1 ? KIND_ICONS[[...kinds][0]!] : Hammer} failed={only?.type === 'action' && only.output?.failed === true} />
  return (
    <div className="min-w-0 flex-1 font-sans text-sm text-muted-foreground">
      {/* The pointer anywhere on the line, as wide as the chat, lights its words a step. */}
      <div className="group/status relative flex items-center gap-2">
        {opens ? (
          // A lone step's arrow stands at the row's end, always there, as T3 Code's; a group's line has none until the pointer is on it.
          <Opens open={open} label={words} onToggle={() => setOpen(o => !o)} end={one !== undefined && (only?.type === 'action' && only.at !== undefined ? <span className="hidden shrink-0 text-xs tabular-nums group-focus-within/status:inline group-hover/status:inline">{formatClock(only.at)}</span> : true)} className={cn('gap-1.5 py-0.5 hover:text-foreground', one !== undefined && 'flex-1')}>
            {mark}
            {head}
          </Opens>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 py-0.5">
            {mark}
            {head}
          </div>
        )}
        {/* Under the pointer, a group says when its last step was taken, at the line's end, as T3 Code's does. */}
        {!one && groupAt !== undefined && <span className="ml-auto hidden shrink-0 pl-2 text-xs tabular-nums group-focus-within/status:inline group-hover/status:inline">{formatClock(groupAt)}</span>}
      </div>
      {open &&
        (only?.type === 'action' ? (
          <CallDetail {...only} />
        ) : (
          <div role="group" aria-label="Steps" className="flex flex-col">
            {shown.map((step, at) => (step.type === 'action' ? <CallLine key={at} {...step} /> : <ThoughtLine key={at} text={step.text} at={step.at} />))}
          </div>
        ))}
      {pictures.length > 0 && <StepPictures pictures={pictures} />}
    </div>
  )
}

/**
 * An image a call read or made, as the chat shows it: where the page loads it, its file's name,
 * and what opens its file beside the chat, for a file of the run's checkout where a pane shows those.
 */
interface StepImage {
  name: string
  src: string
  label: string
  openFile?: () => void
}

/**
 * The images the calls read or made, each once, from this computer's store, as the agent saw them:
 * a file edited since is still the image it was. None where no module keeps images.
 */
function useStepImages(images: readonly KeptImage[]): StepImage[] {
  const store = useImageStore()
  const openFile = useContext(OpenFile)
  const checkout = useContext(Checkout)
  if (!store) return []
  const seen = new Set<string>()
  return images.flatMap(image => {
    if (seen.has(image.name)) return []
    seen.add(image.name)
    const { path } = image
    const label = path !== undefined ? path.slice(path.lastIndexOf('/') + 1) : 'Image'
    // A file outside the checkout (a screenshot in /tmp) is none of the files the pane shows.
    const opens = openFile && path !== undefined && !inCheckout(path, checkout).startsWith('/') ? { openFile: () => openFile(path) } : {}
    return [{ name: image.name, src: store.option.src(image.name), label, ...opens }]
  })
}

/** The images the calls of a stretch of steps read or made, small at the end of the line that stands for it: a turn folded to its line. */
export function CallImages({ images }: { images: readonly KeptImage[] }) {
  const pictures = useStepImages(images)
  return pictures.length > 0 ? <StepImages pictures={pictures} /> : null
}

/** The images the calls among `steps` read or made, the newest last. */
export function stepsImages(steps: readonly ToolStep[]): KeptImage[] {
  return steps.flatMap(step => (step.type === 'action' ? (step.output?.images ?? []) : []))
}

/**
 * The images the steps of a row read or made, under it, as T3 Code shows one: each 230px wide at
 * most, the newest last. A click shows one large, its file's name under it.
 */
function StepPictures({ pictures }: { pictures: readonly StepImage[] }) {
  const [shown, setShown] = useState<StepImage | null>(null)
  return (
    <>
      <ul aria-label="Images" className="mt-1 mb-2 flex flex-wrap gap-2 pl-6.5">
        {pictures.map(picture => (
          <StepPicture key={picture.name} picture={picture} onOpen={() => setShown(picture)} />
        ))}
      </ul>
      <ImageViewer src={shown?.src} name={shown?.label} onOpenFile={shown?.openFile} onClose={() => setShown(null)} />
    </>
  )
}

function StepPicture({ picture, onOpen }: { picture: StepImage; onOpen: () => void }) {
  const [broken, setBroken] = useState(false)
  // One this computer no longer keeps (a record from another computer) is not drawn.
  if (broken) return null
  return (
    // The item is held to 230px, not the image alone: a row of them breaks by the width they are drawn at.
    <li className="max-w-[min(230px,100%)] min-w-0">
      <button type="button" title={picture.label} aria-label={`Open ${picture.label}`} onClick={onOpen} className="focus-ring block max-w-full cursor-zoom-in rounded-lg">
        <img src={picture.src} alt={picture.label} draggable={false} onError={() => setBroken(true)} className="block max-h-80 w-auto max-w-full rounded-lg bg-white object-contain ring-1 ring-hairline" />
      </button>
    </li>
  )
}

/**
 * The images the steps of a folded turn read or made, as Claude Code on the web shows one: small,
 * at its line's end, the newest last. A click shows one large, its file's name under it.
 */
function StepImages({ pictures }: { pictures: readonly StepImage[] }) {
  const [shown, setShown] = useState<StepImage | null>(null)
  return (
    <>
      <span role="group" aria-label="Images" className="-my-1 flex items-center gap-1">
        {pictures.map(picture => (
          <StepThumbnail key={picture.name} picture={picture} onOpen={() => setShown(picture)} />
        ))}
      </span>
      <ImageViewer src={shown?.src} name={shown?.label} onOpenFile={shown?.openFile} onClose={() => setShown(null)} />
    </>
  )
}

function StepThumbnail({ picture, onOpen }: { picture: StepImage; onOpen: () => void }) {
  const [broken, setBroken] = useState(false)
  // One this computer no longer keeps (a record from another computer) is no thumbnail.
  if (broken) return null
  return (
    <button type="button" title={picture.label} aria-label={`Open ${picture.label}`} onClick={onOpen} className="focus-ring size-7 shrink-0 cursor-zoom-in overflow-hidden rounded-md bg-white ring-1 ring-hairline">
      <img src={picture.src} alt="" draggable={false} onError={() => setBroken(true)} className="size-full object-cover" />
    </button>
  )
}
