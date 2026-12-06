import { createContext, Fragment, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { CallDetails } from '../lib/call-details.js'
import type { AgentCalls, BackgroundTask, CallKind } from '@openagt/hooks'
import { Brain, ChevronRight, Eye, Globe, Search, SquarePen, Terminal, Wrench, Zap, type LucideIcon } from 'lucide-react'
import { callsSummary, summaryWords, toolCall, writtenWords, type ToolCall } from '../lib/tool-calls.js'
import { usePreferences } from '../lib/preferences.js'
import type { FileEdit } from '../lib/turn-changes.js'
import { LinesPill } from './ChangedFiles.js'
import { cn } from '../lib/utils.js'
import { formatClock, formatElapsed } from '../lib/format-date.js'
import { Markdown } from './Markdown.js'
import { CROSS_FADE_MS, CrossFade } from './CrossFade.js'
import { CopyButton } from './ui/copy-button.js'
import { tokenWords } from './ContextCircle.js'
import { ColouredLines, languageOf, Pieces, useHighlightedIn, type Piece } from '../lib/highlight.js'

/**
 * What a file named in a step does on a click: opens the pane that shows the run's files, on it.
 * Given by the agent's page when a module of its project has such a pane; without it the name is text.
 */
export const OpenFile = createContext<((path: string) => void) | undefined>(undefined)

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
  // The first second says nothing, as Claude Code on the web's counter does: "0s", "1s" and then "2s" is a line that has just begun, said as a count.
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

// The mark has a column of its own, the words start after it, as T3 Code's rows are laid out; a step that failed has it in red.
export function StepIcon({ icon: Icon, failed = false }: { icon: LucideIcon; failed?: boolean }) {
  return <Icon aria-hidden className={cn('mr-1 size-4 shrink-0', failed ? 'text-danger' : 'opacity-70')} />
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
const CODE = 'max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-chat-code'

// One tool call: the verb in grey, what it was done to in dark, on one line. A command the coding
// agent said in a few words of its own reads as those words ("List project files"), the command
// itself one click further. With a detail or an output it opens, on a click: the detail whole in a
// box (a command with "$" in front) and, under it, what the call printed, in a box that scrolls; a
// call that failed says so, with its exit code when it has one. A call still going on (`live`)
// reads in the present ("Running"), shimmers, and counts the seconds when it says since when.
function CallLine(call: Call) {
  const [open, setOpen] = useState(false)
  const openFile = useContext(OpenFile)
  const { words, label, opens, kind } = callWords(call, false, useContext(RunCalls), openFile)
  const icon = <StepIcon icon={KIND_ICONS[kind]} failed={call.output?.failed === true} />
  if (!opens) return <div className="flex min-w-0 items-center gap-1.5">{icon}{words}</div>
  return (
    <div className="min-w-0">
      {/* Under the pointer and opened, the row says when the step was made. */}
      <Opens open={open} label={label} onToggle={() => setOpen(o => !o)} end={call.at !== undefined ? <span className={cn('shrink-0 text-xs tabular-nums', !open && 'hidden group-hover/step:inline')}>{formatClock(call.at)}</span> : true} className="group/step gap-1.5 hover:text-foreground">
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
        // The line of a group has no arrow until the pointer or the keyboard is on it, as T3 Code's has none.
        <button type="button" aria-expanded={open} aria-label={label} className="flex shrink-0 items-center self-stretch rounded-sm opacity-0 group-hover/status:opacity-100 focus-visible:opacity-100">
          <Caret open={open} />
        </button>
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
 * A call's words on its line: what the agent wrote about it, else the verb and what it was done to,
 * with the lines its edits changed; going on (`live`) in the present ("Running", "Finding all
 * markdown files"), and shimmering, else in the past. `opens` when there is more to see on a click.
 */
function callWords({ label, detail, whole, summary, output, held }: Call, live: boolean, calls: AgentCalls | undefined, openFile?: (path: string) => void): { words: ReactNode; label: string; opens: boolean; kind: CallKind } {
  const call = toolCall(calls, label, detail, output?.changed)
  // What the agent wrote about the call: a command's description, a subagent's task. While it goes
  // on, said as going on ("Finding all markdown files", "Summarizing README"), as Claude Code on the
  // web's live line says what is being done; a subagent's task the agent wrote only as a noun keeps
  // the line's own words ("Starting agent …"). Once done, said as done ("Waited 10 seconds then
  // listed files"), as Claude Code on the web's row says it.
  const said = writtenWords(call, summary, live)
  const named = said ?? [live ? call.doing : call.verb, call.target].filter(Boolean).join(' ')
  const words = (
    <>
      {/* A command that ran is the command itself, in the row's own font, as T3 Code's rows say one; the
          agent's few words for it are the pointer's to read. One that writes a file inline (a
          here-document) is lines of that file, no command to read: it keeps its words. */}
      {!live && call.kind === 'command' && detail !== undefined && !HERE_DOCUMENT.test(detail) ? (
        <span title={named} className="min-w-0 truncate">{detail}</span>
      ) : said !== undefined ? (
        <span className={cn('truncate', live && 'text-shimmer')}>{said}</span>
      ) : (
        <>
          <span className={cn('shrink-0', live && 'text-shimmer')}>{live ? call.doing : call.verb}</span>
          {call.target !== undefined &&
            (call.path !== undefined && openFile && !live ? (
              <FileName name={call.target} path={call.path} openFile={openFile} />
            ) : (
              <span className={cn('truncate', live ? 'text-shimmer' : !call.plain && 'text-foreground')}>{call.target}</span>
            ))}
        </>
      )}
      {call.size !== undefined && <LinesPill {...call.size} />}
      {/* A call that failed says so on its row, in red, as Claude Code on the web's does. */}
      {output?.failed && !live && <span className="shrink-0 text-danger">Failed</span>}
      {output?.stopped && !live && <span className="shrink-0 opacity-70">Stopped</span>}
    </>
  )
  return { words, label: output?.failed && !live ? `${named}, failed` : output?.stopped && !live ? `${named}, stopped` : named, opens: (whole ?? call.detail) !== undefined || output !== undefined || held === true, kind: call.kind }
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
 * A read, opened as Claude Code on the web opens one: the file's path on a line of its own (a
 * click opens the file beside the chat), and under it the lines it read, numbered and in the
 * chat's code colours, in a box that scrolls once taller than 400px.
 */
function ReadDetail({ path, read }: { path: string; read: FileLines }) {
  const openFile = useContext(OpenFile)
  const coloured = useHighlightedIn(read.lines.map(line => line.text).join('\n'), languageOf(path))
  // The widest number, and the room after it.
  const width = `${String(read.lines.at(-1)!.number).length}ch`
  return (
    <div className="mt-1.5 flex flex-col gap-2">
      {openFile ? (
        <button type="button" title={`Open ${path}`} onClick={() => openFile(path)} className="min-w-0 truncate text-left text-chat-code text-foreground hover:underline hover:underline-offset-2">
          {path}
        </button>
      ) : (
        <div className="min-w-0 truncate text-chat-code text-foreground">{path}</div>
      )}
      <div aria-label="File" className="max-h-[400px] overflow-auto rounded-lg border border-border py-1.5 font-mono text-chat-code">
        {read.lines.map((line, i) => (
          <div key={line.number} className="flex w-max min-w-full whitespace-pre text-foreground">
            <span className="shrink-0 select-none pr-4 pl-3 text-right tabular-nums text-faint-foreground" style={{ width: `calc(${width} + 1.75rem)` }}>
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

function ColouredLine({ pieces }: { pieces: Piece[] }) {
  return pieces.length === 0 ? ' ' : <Pieces pieces={pieces} />
}

/** What any other call was given, and what it printed. */
function GivenDetail({ call, whole, output, children }: { call: ToolCall; whole: string | undefined; output: CallOutput | undefined; children?: ReactNode }) {
  const given = whole ?? call.detail
  const command = call.kind === 'command' && given !== undefined
  const coloured = useHighlightedIn(command ? given : '', command ? 'shellscript' : undefined)
  return (
    <div className="mt-1 mb-2 flex flex-col gap-1.5">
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
      {/* That it failed is on its row; here, the exit code when it has one. */}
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

/**
 * The moving dots in front of what is going on now, at the start of the words' own column, where
 * the line's words start, with the words after them. They are level with the middle of the words'
 * small letters, a pixel and a half under the middle of the line (measured on the page's 14px
 * font), not with the line's middle, which reads as above the words.
 */
function LiveDots({ leaving = false }: { leaving?: boolean }) {
  return (
    <span className={cn('relative top-[1.5px] flex w-[18px] shrink-0 items-center', leaving && 'dots-leave')}>
      <Dots />
    </span>
  )
}

/**
 * The dots of a line that stops going on (`live` turning false) on the same row: they shrink away
 * while its words cross-fade, so the words glide left into the dots' place rather than jump there,
 * as Claude Code on the web's do (measured: about 30px in 0.2s, with the fade).
 */
export function LeavingDots({ live }: { live: boolean }) {
  const [was, setWas] = useState(live)
  const [leaving, setLeaving] = useState(false)
  if (was !== live) {
    setWas(live)
    setLeaving(!live)
  }
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(false), CROSS_FADE_MS + 40)
    return () => clearTimeout(timer)
  }, [leaving])
  if (!live && !leaving) return null
  return <LiveDots leaving={leaving} />
}

// What the agent thought between two calls: no row of the chat, one line inside an opened group.
// The line is the thought's own first words rather than the word "Thought", which said nothing and
// made half the panel's rows read the same; the thought whole is one click further.
// Opened, its row says "Thought" and when, and the thought is whole under it, as T3 Code's.
function ThoughtLine({ text, at }: { text: string; at?: string | undefined }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="min-w-0">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label="Thought" className="flex min-h-6 w-full min-w-0 items-center gap-1.5 text-left hover:text-foreground">
        <StepIcon icon={Brain} />
        {/* Room for the slant of its last letter, which `truncate` would clip. */}
        <span className="truncate">{open ? 'Thought' : firstWords(text)}</span>
        {open && at !== undefined && <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums">{formatClock(at)}</span>}
        <ChevronRight aria-hidden className={cn('size-3 shrink-0 opacity-70 transition-transform', !(open && at !== undefined) && 'ml-auto', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="mt-1 mb-2 pl-6.5 text-foreground">
          <Markdown text={text} look="compact" />
        </div>
      )}
    </div>
  )
}

// The last line of the chat while the agent works and no step of it is going on: while it thinks,
// while its reply streams, while it starts. Moving dots, and the seconds counting from the start of
// the turn (`since`), so the count goes on from one step to the next. No word stands for what the
// agent does then, as Claude Code on the web has none ("Thinking" said no more than the dots do);
// a step going on is said on its own steps row instead (`ToolCalls`), with the seconds after it.
// The tokens come once the turn has answered something (`tokens`, the caller's to give or not).
export function LiveLine({ since, tokens }: { since?: string | undefined; tokens?: number | undefined }) {
  return (
    <div role="status" className="relative flex min-w-0 flex-1 items-center gap-2 font-sans text-sm text-muted-foreground">
      <LiveDots />
      {since !== undefined && <Seconds since={since} />}
      {tokens !== undefined && <TokenCount tokens={tokens} />}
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
    <div role="status" className="relative flex min-w-0 flex-1 items-center gap-2 font-sans text-sm text-muted-foreground">
      <LiveDots />
      <span className="shrink-0">Waiting on {what}:</span>
      <code className="min-w-0 truncate font-mono text-chat-code text-foreground" title={tasks.map(task => task.command ?? task.description ?? task.id).join('\n')}>
        {oldest.command ?? oldest.description ?? oldest.id}
      </code>
      {tasks.length > 1 && <span className="shrink-0">and {tasks.length - 1} more</span>}
      <Seconds since={oldest.since} />
    </div>
  )
}

/** How long a token count takes to count up to its new value. */
const COUNT_MS = 360

/** A token count that counts up to a new value, fast and then slower, as Claude Code on the web's does. */
function TokenCount({ tokens }: { tokens: number }) {
  const [shown, setShown] = useState(() => (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? tokens : 0))
  const from = useRef(shown)
  useEffect(() => {
    const start = Math.max(0, from.current)
    if (start === tokens) return
    let frame = 0
    const began = performance.now()
    const step = (now: number) => {
      // A frame's time may be a moment before the count began.
      const t = Math.min(1, Math.max(0, (now - began) / COUNT_MS))
      const value = Math.round(start + (tokens - start) * (1 - (1 - t) ** 3))
      from.current = value
      setShown(value)
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [tokens])
  // Nothing to say until it has counted to something.
  if (shown <= 0) return null
  return (
    <span className="flex shrink-0 items-center gap-2 tabular-nums">
      <span aria-hidden>·</span>
      {tokenWords(shown)} tokens written
    </span>
  )
}


// The agent's steps between two messages, as Claude Code on the web draws them: one grey line
// counting the commands and naming the file the edits changed with how much ("Ran 2 commands,
// edited README.md +12 −54"), opening to one bordered panel with a row per step, a line between
// two rows, each row opening further. `lead` is a row the panel opens with: the session's
// set-up, before the first turn's steps. A lone call is its own line ("Read AGENTS.md"), opening
// to its detail, or to the panel when a lead goes with it: the lead, then that detail, the call
// named once, on the line. A run with no call in it is the thought it holds, for a person who asked
// to see those, and nothing otherwise.
export function ToolCalls({ steps, lead, live }: { steps: readonly ToolStep[]; lead?: ReactNode; live?: { call: Call; since?: string | undefined } | undefined }) {
  const [open, setOpen] = useState(false)
  const openFile = useContext(OpenFile)
  const agentCalls = useContext(RunCalls)
  // What the agent thought between two calls is not a step it took, and Claude Code on the web's
  // panel has none of it. Shown only to a person who asked for it in Settings.
  const thinking = usePreferences().showThinking === true
  const shown = thinking ? steps : steps.filter(step => step.type === 'action')
  const calls = steps.filter(step => step.type === 'action')
  if (calls.length === 0 && !live) {
    if (shown.length === 0) return null
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-3 font-sans text-sm text-muted-foreground">
        {lead}
        {shown.map((step, at) => step.type === 'thought' && <ThoughtLine key={at} text={step.text} at={step.at} />)}
      </div>
    )
  }
  const summary = callsSummary(calls.map(call => ({ ...toolCall(agentCalls, call.label, call.detail, call.output?.changed), ...(call.output?.failed ? { failed: true as const } : {}) })))
  const only = !live && shown.length === 1 && shown[0]!.type === 'action' ? shown[0] : undefined
  // The row's words: the call going on now, as going on; once it is done, as Claude Code on the
  // web's row does, the same row says the steps it took ("Ran 2 commands"), the old words fading
  // out as the new come in. A row of one call says that call.
  const going = live ? callWords(live.call, true, agentCalls) : undefined
  const one = only ? callWords(only, false, agentCalls, openFile) : undefined
  const words = going?.label ?? one?.label ?? summaryWords(summary)
  const head = going ? (
    <CrossFade id={`live:${live!.call.id ?? `${live!.call.label} ${live!.call.detail ?? ''}`}`}>{going.words}</CrossFade>
  ) : one ? (
    <CrossFade id="one">{one.words}</CrossFade>
  ) : (
    <CrossFade id="steps">
      <span className="min-w-0 truncate text-left">
        {summary.parts.map((part, at) => (
          <Fragment key={at}>
            <span className="group-hover/status:text-foreground group-has-focus-visible/status:text-foreground">
              {at > 0 && ', '}
              {part.words}
            </span>
            {part.target !== undefined && <span className="text-foreground"> {part.target}</span>}
          </Fragment>
        ))}
      </span>
      {summary.size !== undefined && <LinesPill {...summary.size} />}
    </CrossFade>
  )
  const opens = one ? one.opens || lead !== undefined : true
  const groupAt = [...calls].reverse().find(call => call.at !== undefined)?.at
  // The line's mark: a lone call's own, the kind's when the steps are all of one kind, else a tool.
  const kinds = new Set(calls.map(call => toolCall(agentCalls, call.label, call.detail, call.output?.changed).kind))
  const mark = live ? undefined : <StepIcon icon={one ? KIND_ICONS[one.kind] : kinds.size === 1 ? KIND_ICONS[[...kinds][0]!] : Wrench} failed={only?.type === 'action' && only.output?.failed === true} />
  return (
    <div className="min-w-0 flex-1 font-sans text-sm text-muted-foreground">
      {/* The pointer anywhere on the line, as wide as the chat, lights its words a step: the
          grey ones to the file's dimmed white, the file to full white, as Claude Code's do. */}
      <div className="group/status relative flex items-center gap-2" {...(live ? { role: 'status' } : {})}>
        <LeavingDots live={live !== undefined} />
        {opens ? (
          // A lone step's arrow stands at the row's end, always there, as T3 Code's; a group's line has none until the pointer is on it.
          <Opens open={open} label={words} onToggle={() => setOpen(o => !o)} end={one !== undefined && !live && (only?.type === 'action' && only.at !== undefined && !lead ? <span className={cn('shrink-0 text-xs tabular-nums', !open && 'hidden group-hover/status:inline')}>{formatClock(only.at)}</span> : true)} className={cn('gap-1.5 py-0.5 hover:text-foreground', one !== undefined && !live && 'flex-1')}>
            {mark}
            {head}
            {live?.since !== undefined && <Seconds since={live.since} />}
          </Opens>
        ) : (
          <div className="flex min-w-0 items-center gap-1.5 py-0.5">
            {mark}
            {head}
            {live?.since !== undefined && <Seconds since={live.since} />}
          </div>
        )}
        {/* An opened group says when its last step was taken, at the line's end, as T3 Code's does. */}
        {open && !one && !live && groupAt !== undefined && <span className="ml-auto shrink-0 pl-2 text-xs tabular-nums">{formatClock(groupAt)}</span>}
      </div>
      {/* The panel: no fill, its edge where the line's words start, a line between two rows. */}
      {open &&
        (one && only?.type === 'action' && !lead ? (
          <CallDetail {...only} />
        ) : (
          <div role="group" aria-label="Steps" className="flex flex-col">
            {lead && <div className="py-1 pl-7">{lead}</div>}
            {/* A lone call the line already names opens, under the lead, to its detail: its line again would name it twice. */}
            {shown.map((step, at) => (
              <div key={at} className="py-1">
                {step === only ? <CallDetail {...only} /> : step.type === 'action' ? <CallLine {...step} /> : <ThoughtLine text={step.text} at={step.at} />}
              </div>
            ))}
            {live && (
              <div className="py-1">
                <div className="flex min-w-0 items-center gap-1.5">{going!.words}</div>
                <CallDetail {...live.call} />
              </div>
            )}
          </div>
        ))}
    </div>
  )
}
