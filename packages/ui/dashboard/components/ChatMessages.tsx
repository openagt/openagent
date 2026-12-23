import type { By, ChoiceRequest, KeptImage, QuestionAnswered } from '@openagt/hooks'
import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CalendarClock, Check, CircleX, Copy, ListTodo, PencilLine, TriangleAlert } from 'lucide-react'
import { byOpenAgent, whoWords } from '../../src/client.js'
import { useFileStore, useImageStore } from '../lib/box-attachments.js'
import { isKeptFile, keptFileName } from '../lib/attachments.js'
import { formatClock } from '../lib/format-date.js'
import type { Changed, ContextChange, LoadedEvent, SentPrompt } from '../lib/sent-context.js'
import { DaemonDown } from '../lib/use-daemon-health.js'
import type { NewsItem, SchedulerNews } from '../lib/scheduler-message.js'
import { pathsIn, useFileNames } from '../lib/use-file-names.js'
import { inPlace } from '../lib/in-place.js'
import { capitalized, cn } from '../lib/utils.js'
import { onSkillFile } from '../rpc/reads.js'
import { Code } from './Code.js'
import { ImageTiles } from './ImageTiles.js'
import { Markdown } from './Markdown.js'
import { GitHubMark } from './TeamSignIn.js'
import { CallRun, Caret, Dots, OpenChevron } from './ToolCalls.js'
import { Dialog } from './ui/dialog.js'

// The chat's messages: the person's (sent, or waiting for the agent to read it), what else they did
// (a press on the session, a Stop, an answer to a question), each a bubble on the right, and the
// agent's replies.

/**
 * A question the person did not answer in its card but wrote a message instead of: one grey line,
 * as Claude Code on the web folds it, `Asked "Background"  Replied in chat`, opening to the question.
 * Named by its header, else by the question itself.
 */
export function PassedChoice({ choice, footer }: { choice: ChoiceRequest; footer?: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="min-w-0 flex-1 font-sans text-sm text-muted-foreground">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex max-w-full min-w-0 items-center gap-1.5 py-0.5 text-left hover:text-foreground">
        <span className="truncate">Asked “{choice.header ?? choice.title}”</span>
        <span className="shrink-0">Replied in chat</span>
        <Caret open={open} />
      </button>
      {open && (
        <div className="mt-1.5 flex flex-col gap-1.5">
          <div>{choice.title}</div>
          {footer}
        </div>
      )}
    </div>
  )
}

/**
 * The message being written: its words as they arrive, each block of it coming in out of nothing, as T3 Code writes one.
 * Drawn as a finished reply is ({@link Reply}), so the finished message takes its place without a jump.
 */
export function Writing({ text }: { text: string }) {
  return (
    <div className="min-w-0 flex-1 font-sans text-foreground">
      <Markdown text={text} fade />
    </div>
  )
}

/**
 * The agent's reply, whole, as Markdown, in the page's own font rather than the log's. The image files it names that the run's log kept (`images`) are drawn from this
 * computer's copies, each by its address as the message wrote it.
 */
export function Reply({ text, images }: { text: string; images?: readonly KeptImage[] | undefined }) {
  const store = useImageStore()
  const shown = useMemo(() => (store && images !== undefined && images.length > 0 ? Object.fromEntries(images.flatMap(image => (image.path !== undefined ? [[image.path, store.option.src(image.name)]] : []))) : undefined), [store, images])
  return (
    <div className="min-w-0 flex-1 font-sans text-foreground">
      <Markdown text={text} {...(shown !== undefined ? { images: shown } : {})} />
    </div>
  )
}

/** A button that copies a message, as Claude Code on the web has one under each message: a check for a beat once copied, then the copy icon again. */
function CopyMessage({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <button
      type="button"
      aria-label={copied ? 'Copied' : 'Copy this message'}
      title={copied ? 'Copied' : 'Copy this message'}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => {
            setCopied(true)
            clearTimeout(timer.current)
            timer.current = setTimeout(() => setCopied(false), 1500)
          },
          () => undefined,
        )
      }}
      className="flex size-6 items-center justify-center rounded-lg hover:bg-accent hover:text-accent-foreground"
    >
      {copied ? <Check className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />}
    </button>
  )
}

/** When a message was said, small and grey, the whole date on hover. */
function SaidAt({ at }: { at: string }) {
  return (
    <time dateTime={at} title={new Date(at).toLocaleString()} className="text-xs whitespace-nowrap tabular-nums">
      {formatClock(at)}
    </time>
  )
}

/**
 * Under the agent's last message of a turn it finished: a button that copies it, and when it was
 * said. Under the pointer or the keyboard only, as T3 Code's is; always on a touch screen.
 */
export function ReplyFooter({ text, at }: { text: string; at?: string | undefined }) {
  return (
    <div className="flex h-6 items-center gap-2 font-sans text-muted-foreground opacity-0 transition-opacity group-focus-within/reply:opacity-100 group-hover/reply:opacity-100 pointer-coarse:opacity-100">
      <CopyMessage text={text} />
      {at !== undefined && <SaidAt at={at} />}
    </div>
  )
}

// More than this many lines, or this many characters, and the user's own message is cut short
// behind "Show more".
const PROMPT_LINES = 8
const PROMPT_CHARS = 600

// A long message, cut short: at its sixth line, as many lines as fill what a cut at a height did,
// so its next line never shows the top of its letters under the cut (a height cuts wherever the
// lines and the room between paragraphs fall), and that last line fades out into the "Show more"
// under it. The clamp counts the lines of all its paragraphs; `1lh` is a chat line (`text-chat`).
const PROMPT_CUT = 'line-clamp-6 text-chat [mask-image:linear-gradient(to_bottom,#000_calc(100%-1lh),transparent)]'

function isTall(text: string): boolean {
  return text.length > PROMPT_CHARS || text.trim().split('\n').length > PROMPT_LINES
}

/** The bubble of what a person did: a message, a press, a Stop, an answer. */
const BUBBLE = 'max-w-[85%] min-w-0 rounded-lg bg-(--sent)'

/** The person's message in its box, as typed: a long one cut short, with "Show more" under it. */
function MessageBox({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false)
  const tall = isTall(text)
  return (
    <div role="group" aria-label={label} className={cn(BUBBLE, 'px-4 py-3')}>
      {/* A long word (an address as typed) breaks at the box's edge rather than running past it. */}
      <div className={cn('[overflow-wrap:anywhere]', tall && !open && PROMPT_CUT)}>
        <Markdown text={text} typed />
      </div>
      {tall && (
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="mt-1 text-xs text-muted-foreground hover:text-foreground">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

/**
 * The images and files a message of the person's went with, by their names, as tiles in a row over
 * its box, at its right: an image shown, a file by its name, which downloads it, from the module that
 * keeps its kind. One of a kind no module here keeps is left out.
 */
function MessageAttachments({ attachments }: { attachments: string[] | undefined }) {
  const images = useImageStore()
  const files = useFileStore()
  const tiles = (attachments ?? []).flatMap((name, at) => {
    const key = `${at}:${name}`
    if (isKeptFile(name)) return files ? [{ key, src: files.option.src(name), file: { name: keptFileName(name) } }] : []
    return images ? [{ key, src: images.option.src(name) }] : []
  })
  return <ImageTiles tiles={tiles} className="mb-2 max-w-[80%] justify-end" />
}

// A question and the answer the person gave it, in place of the sentence the agent was resumed
// with: a bubble on the right, as all a person did is (the rule at the top of `EventList.tsx`), the
// question and the answer under it in grey. A skipped one says so where the answer would be.
// The questions answered with it (`next`) follow it in the same box, each with its answer.
// The sentence says no more than the box does (#2912): there is a line under the box only where `sent` has more to open.
// `from`: who answered, when that is someone else than the person the session is for, as over a message.
export function Answer({ question, answer, next = [], sent, from }: QuestionAnswered & { next?: QuestionAnswered[] | undefined; sent?: SentPrompt | undefined; from?: By | undefined }) {
  const label = from !== undefined ? `Answer from ${whoWords(from)}` : 'Your answer'
  const box = (
    <div role="group" aria-label={label} className={cn(BUBBLE, 'flex flex-col gap-0.5 px-4 py-3 text-sm [overflow-wrap:anywhere]')}>
      {[{ question, ...(answer !== undefined ? { answer } : {}) }, ...next].map((each, at) => (
        <Fragment key={at}>
          <div className={cn('font-medium text-foreground', at > 0 && 'mt-2')}>{each.question}</div>
          {each.answer !== undefined ? <div className="text-muted-foreground">{each.answer}</div> : <div className="italic text-muted-foreground">Skipped</div>}
        </Fragment>
      ))}
    </div>
  )
  return (
    <div className="group/prompt flex min-w-0 flex-1 flex-col items-end font-sans">
      {from !== undefined && <SentBy by={from} className="mb-1 pr-1" />}
      {box}
      {sent !== undefined && (opensSent(sent) || sent.change !== undefined) && <MessageLine sent={sent} label={`${label}, in OpenAgent's words`} className="items-end" />}
    </div>
  )
}

/**
 * What a person did to the session that is no message: a press (Push, Merge, Set aside), a Stop. A
 * bubble on the right, as all a person did is (the rule at the top of `EventList.tsx`), its words
 * OpenAgent's. As a message, it has its time under it while the pointer is on it, and names who did it (`from`)
 * only when that is someone else than the person the session is for.
 */
export function ActBubble({ words, at, from }: { words: string; at?: string | undefined; from?: By | undefined }) {
  const label = from !== undefined ? `Done by ${whoWords(from)}` : 'Done by you'
  return (
    <div className="group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground">
      {from !== undefined && <SentBy by={from} className="mb-1 pr-1" />}
      <div role="group" aria-label={label} className={cn(BUBBLE, 'px-4 py-3 text-chat [overflow-wrap:anywhere]')}>
        {words}
      </div>
      <MessageLine sent={undefined} label={label} className="items-end">
        {at !== undefined && <SaidAt at={at} />}
      </MessageLine>
    </div>
  )
}

// A message sent while the agent works that it has not read yet, as Claude Code on the web keeps
// one: a bubble as a sent message's, and under it, at its right, in the place and the look of a
// sent message's line of its time and copy, when the agent reads it, a small Send now, and on hover
// the copy and Cancel and edit. Nothing is drawn to the left of the bubble (2026-12-03). A message
// queued for after the turn (⌘Enter) is not in the chat: the bar over the message box keeps it
// (`QueuedBar.tsx`).
export function WaitingPrompt({ text, waiting, attachments }: { text: string; waiting: Waiting; attachments?: string[] | undefined }) {
  const down = useContext(DaemonDown)
  return (
    <div className="group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground bubble-in">
      <MessageAttachments attachments={attachments} />
      <MessageBox text={text} label="Your message, waiting" />
      {/* Its line, under the bubble as a sent message's is: when the agent reads it and Send now always, the copy and Cancel and edit while the pointer is on it, and always to a finger. */}
      <div role="group" aria-label="Waiting message" className="mt-1.5 flex h-6 max-w-full items-center justify-end gap-1 text-muted-foreground">
        <span className="shrink-0 px-1 text-xs leading-6">{waiting.next ? 'Starts the next turn' : "Read at the agent's next step"}</span>
        {waiting.onSendNow && (
          <button
            type="button"
            onClick={waiting.onSendNow}
            disabled={down || waiting.sendingNow}
            title="The agent reads the messages waiting now; what it runs goes on in the background"
            className="shrink-0 rounded-md px-1.5 text-xs leading-6 underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
          >
            {waiting.sendingNow ? 'Sending…' : 'Send now'}
          </button>
        )}
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover/prompt:opacity-100 pointer-coarse:opacity-100">
          <CopyMessage text={text} />
          {waiting.onEdit && (
            <button type="button" aria-label="Cancel and edit message" title="Cancel and edit message" onClick={waiting.onEdit} disabled={down} className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground disabled:opacity-50">
              <PencilLine className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>
      {waiting.refused && <p role="alert" className="text-xs text-danger">{waiting.refused}</p>}
    </div>
  )
}

// The user's own message: a soft box on the right, as all a person did is (the rule at the top of
// `EventList.tsx`), as Markdown in the page's font. No label says
// whose it is; the place and the box do. A long one is cut short with "Show more" under it. Under
// the box, its line ({@link MessageLine}).
// `sent`: what the agent was sent, opened from that line when it is more than the person's words.
// `attachments`: the images and files it went with, by their names, as tiles in a row over the box,
// at its right; shown from the modules that keep them; an image this computer no longer keeps (a
// record from another computer) says so on its tile.
// `fresh`: a message just sent, which slides in where it lands, as Claude Code on the web's does.
// `from`: who sent it, when that is someone else than the person the session is for, named
// over it with their picture.
export function Prompt({ text, at, sent, attachments, fresh = false, from }: { text: string; at?: string | undefined; sent?: SentPrompt | undefined; attachments?: string[] | undefined; fresh?: boolean; from?: By | undefined }) {
  const label = from !== undefined ? `Message from ${whoWords(from)}` : 'Your message'
  return (
    <div className={`group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground ${fresh ? 'bubble-in' : ''}`}>
      {from !== undefined && <SentBy by={from} className="mb-1 pr-1" />}
      <MessageAttachments attachments={attachments} />
      <MessageBox text={text} label={label} />
      <MessageLine sent={sent} label={label} className="items-end">
        {at !== undefined && <SaidAt at={at} />}
        <CopyMessage text={text} />
      </MessageLine>
    </div>
  )
}

/** A message the working agent has not read yet, read at its next step, and what can be done with it. */
export interface Waiting {
  /** Send now: the agent reads it, and every message waiting with it, at once. */
  onSendNow?: (() => void) | undefined
  /** Send now is on its way. */
  sendingNow?: boolean | undefined
  /** Why the run refused the last Send now. */
  refused?: string | undefined
  /** Cancel and edit: it goes back into the box. */
  onEdit?: (() => void) | undefined
  /** The turn ended before the agent read it: it is the prompt the run goes on with, as one queued for after the turn is. */
  next?: boolean | undefined
}

/** A waiting message, as the feed is given it. */
export interface WaitingMessage extends Waiting {
  id: string
  text: string
  /** The images and files it goes with, by the names the dashboard kept them under (`attachments.ts`). */
  attachments?: string[] | undefined
}

/** Whether the agent was sent more with a message than the chat shows of it. */
const opensSent = ({ words, injected }: SentPrompt): boolean => words !== undefined || injected.length > 0

/** What the line under a message opens: what the agent was sent with it, or what changed in its context. */
type Opened = 'sent' | 'change'

/** A press on a message's line that opens a panel under it. */
function OpensPanel({ open, onPress, children }: { open: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onPress} aria-expanded={open} className="flex items-center gap-1 whitespace-nowrap hover:text-foreground">
      <span>{children}</span>
      <OpenChevron open={open} className="size-3.5 shrink-0" />
    </button>
  )
}

/**
 * The one line under a message's box: "Sent prompt", which opens what the agent was sent beside the person's words
 * ({@link SentPanel}); "Context changed", when its context did, which opens what did ({@link ChangePanel}); then its
 * time and its copy (`children`). Shown while the pointer is on the message (its `group/prompt`), always to a finger,
 * and while a panel of it is open, so the press that closes it stays. Its room is always there, so nothing moves when it shows.
 */
function MessageLine({ sent, label, className, children }: { sent: SentPrompt | undefined; label: string; className: string; children?: ReactNode }) {
  const [open, setOpen] = useState<Opened>()
  const press = (panel: Opened) => () => setOpen(now => (now === panel ? undefined : panel))
  return (
    <div className={cn('mt-1 flex w-full max-w-[80%] min-w-0 flex-col', className)}>
      <div className={cn('flex h-6 items-center gap-2 text-xs text-muted-foreground transition-opacity', open === undefined && 'opacity-0 focus-within:opacity-100 group-hover/prompt:opacity-100 pointer-coarse:opacity-100')}>
        {sent !== undefined && opensSent(sent) && (
          <OpensPanel open={open === 'sent'} onPress={press('sent')}>
            Sent prompt
          </OpensPanel>
        )}
        {sent?.change !== undefined && (
          <OpensPanel open={open === 'change'} onPress={press('change')}>
            Context changed
          </OpensPanel>
        )}
        {children}
      </div>
      {open === 'sent' && sent !== undefined && <SentPanel sent={sent} label={label} />}
      {open === 'change' && sent?.change !== undefined && <ChangePanel change={sent.change} />}
    </div>
  )
}

/** The box a message's line opens under it: as high as fits the chat, what is more scrolls, over its `foot`, which stays in view. */
function Panel({ foot, children }: { foot?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-1 w-full min-w-0 overflow-hidden rounded-lg border border-border text-left text-xs text-muted-foreground">
      <div className="max-h-96 overflow-auto">{children}</div>
      {foot}
    </div>
  )
}

/**
 * What the agent was sent with a message ({@link SentText}) at a glance, under the message: what each file says and each
 * description folded, in a box that scrolls. With the whole context, "See entire context", a bar at the box's foot,
 * opens all of it in a popup, with nothing folded but each skill's `SKILL.md`.
 */
function SentPanel({ sent, label }: { sent: SentPrompt; label: string }) {
  const [whole, setWhole] = useState(false)
  const text = <SentText sent={sent} label={label} />
  return (
    <>
      <Panel
        foot={
          sent.loaded !== undefined && (
            <button type="button" onClick={() => setWhole(true)} className="block w-full border-t border-border px-3 py-2 text-center text-sm font-medium text-foreground -outline-offset-2 hover:bg-muted">
              See entire context
            </button>
          )
        }
      >
        {text}
      </Panel>
      <Dialog open={whole} onOpenChange={setWhole} title="Entire context" wide>
        <Unfolded.Provider value>
          <div className="text-left text-xs text-muted-foreground">{text}</div>
        </Unfolded.Provider>
      </Dialog>
    </>
  )
}

/** What changed in the agent's context since the message before, under the message: each thing that was added, changed or went, and no other. */
function ChangePanel({ change: { files, servers, skills, system } }: { change: ContextChange }) {
  return (
    <Panel>
      <div className="divide-y divide-border">
        <ChangedPart label="Files" things={files}>
          {(file, how) => <ListedPath key={file.path} file={file} how={how} />}
        </ChangedPart>
        <ChangedPart label="MCP servers" things={servers}>
          {({ name, without, instructions }, how) => <Described key={name} name={name} description={how === 'gone' ? undefined : instructions} note={how !== 'gone' && without !== undefined ? `${how}, ${WITHOUT[without]}` : how} />}
        </ChangedPart>
        <ChangedPart label="Skills" things={skills}>
          {({ name, description, file }, how) => <Described key={name} name={name} {...(how === 'gone' ? { description: undefined } : { description, file })} note={how} />}
        </ChangedPart>
        {system !== undefined && (
          <SentPart label="System prompt" note={system === '' ? "OpenAgent's words in it are gone" : "OpenAgent's words in it, as they are now"}>
            {system !== '' && <SentWords text={system} />}
          </SentPart>
        )}
      </div>
    </Panel>
  )
}

/** One kind of thing of which some changed, each said with how; nothing when none did. */
function ChangedPart<Thing>({ label, things, children }: { label: string; things: Changed<Thing>; children: (thing: Thing, how: keyof Changed<Thing>) => ReactNode }) {
  const said = (['added', 'changed', 'gone'] as const).flatMap(how => things[how].map(thing => children(thing, how)))
  if (said.length === 0) return null
  return (
    <SentPart label={label}>
      <ul className="flex flex-col gap-1">{said}</ul>
    </SentPart>
  )
}

/** Why a server gives the agent no tools. */
const WITHOUT = { login: 'not connected: it needs a login', connection: 'it failed to connect' }

/** Whether all the agent was given stands open, with nothing folded but each skill's `SKILL.md`, as in the popup of all of it. */
const Unfolded = createContext(false)

/**
 * A thing the agent was given, on a line of its own; what it says (`children`), when that is known, is folded under the line,
 * in a box of its own, a press anywhere on the line opening it. `folds`: in the popup too.
 */
function Listed({ line, folds = false, children }: { line: ReactNode; folds?: boolean; children?: ReactNode }) {
  const unfolded = useContext(Unfolded) && !folds
  const [open, setOpen] = useState(false)
  const opens = children !== undefined && !unfolded
  return (
    <li>
      {opens ? (
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-center gap-1 text-left hover:text-foreground">
          <span className="min-w-0">{line}</span>
          <OpenChevron open={open} className="size-3 shrink-0" />
        </button>
      ) : (
        line
      )}
      {children !== undefined && (open || unfolded) && <div className="mt-1 mb-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-foreground">{children}</div>}
    </li>
  )
}

/**
 * What the agent was sent with a message, in three categories (#2820). The user prompt: the text it was sent, exactly, as
 * one block: the message's own words (a later message of the person's has them in its bubble alone), then each part put after them, every part under a line saying who put it there,
 * which a selection of the text leaves out. `label`: whose the words are. Then, when its program said (`loaded`), what
 * OpenAgent put in its system prompt, and all else it has. A prompt alone has no category over it: the line that opens it
 * names it. One rule of colour for all of it: who or what a part is in grey, what the agent was given, and the name of a
 * thing ({@link Code}), in the text's colour, on one ground.
 */
function SentText({ sent: { words, injected, loaded }, label }: { sent: SentPrompt; label: string }) {
  const prompt = (
    <>
      {words !== undefined && (
        <SentPart label={label}>
          <SentWords text={words} />
        </SentPart>
      )}
      {injected.map(({ text, plugin }, at) => (
        <SentPart key={at} {...(plugin !== undefined ? { label: 'Injected by plugin', name: plugin } : { label: 'Injected by OpenAgent' })}>
          <SentWords text={text} />
        </SentPart>
      ))}
    </>
  )
  if (loaded === undefined) return <div className="divide-y divide-border">{prompt}</div>
  return (
    <>
      <SentCategory name="User prompt">{prompt}</SentCategory>
      {loaded.system !== undefined && (
        <SentCategory name="System prompt">
          <SentPart label="Injected by OpenAgent" note="after the agent's built-in system prompt">
            <SentWords text={loaded.system} />
          </SentPart>
        </SentCategory>
      )}
      {loaded.files.length + loaded.servers.length + loaded.skills.length > 0 && (
        <SentCategory name="Additional context">
          <LoadedParts loaded={loaded} />
        </SentCategory>
      )}
    </>
  )
}

/** All the agent has beside its prompts, as its program said: the instruction files, each with when it reads it, its MCP servers, and the skills. What a file says and each description are folded under their own line. */
function LoadedParts({ loaded: { files, servers, skills } }: { loaded: LoadedEvent }) {
  return (
    <>
      {files.length > 0 && (
        <SentPart label="Files">
          <ul className="flex flex-col gap-1">
            {files.map(file => (
              <ListedPath key={file.path} file={file} />
            ))}
          </ul>
        </SentPart>
      )}
      {servers.length > 0 && (
        <SentPart label="MCP servers" {...(servers.some(server => server.instructions !== undefined) ? { note: 'agent always reads the following MCP descriptions' } : {})}>
          <ul className="flex flex-col gap-1">
            {servers.map(({ name, without, instructions }) => (
              <Described key={name} name={name} description={instructions} note={without && WITHOUT[without]} />
            ))}
          </ul>
        </SentPart>
      )}
      {skills.length > 0 && (
        <SentPart label="Skills" note="agent always reads the following skill descriptions">
          <ul className="flex flex-col gap-1">
            {skills.map(({ name, description, file }) => (
              <Described key={name} name={name} description={description} file={file} />
            ))}
          </ul>
        </SentPart>
      )}
    </>
  )
}

/** An instruction file, with when the agent reads it, over what it says. `how`: what became of it, in a list of changes. */
function ListedPath({ file: { path, only, text }, how }: { file: LoadedEvent['files'][number]; how?: keyof Changed<never> }) {
  const line = (
    <>
      <Code>{path}</Code>
      <span className="text-muted-foreground">
        {' ('}
        {how !== undefined && how}
        {how !== undefined && how !== 'gone' && ', '}
        {how !== 'gone' && (only === undefined ? 'agent always reads it' : `agent reads it only if working ${only.every(place => place.endsWith('/')) ? 'inside' : 'on'} `)}
        {how !== 'gone' &&
          only?.map((place, at) => (
            <Fragment key={place}>
              {at > 0 && ' or '}
              <Code>{place}</Code>
            </Fragment>
          ))}
        )
      </span>
    </>
  )
  return <Listed line={line}>{how !== 'gone' && text !== undefined ? <SentWords text={text.trim()} /> : undefined}</Listed>
}

/** A skill or an MCP server: its name, over its description, when it has one, and a skill's `SKILL.md`, when the log kept it (`file`). `note`: what is wrong with it. */
function Described({ name, description, note, file }: { name: string; description: string | undefined; note?: string | undefined; file?: string | undefined }) {
  const line = (
    <>
      <Code>{name}</Code>
      {note !== undefined && <span className="text-muted-foreground"> ({note})</span>}
    </>
  )
  return (
    <Listed line={line}>
      {description !== undefined || file !== undefined ? (
        <>
          {description !== undefined && <div className="wrap-anywhere whitespace-pre-wrap">{description}</div>}
          {file !== undefined && <SkillFile file={file} />}
        </>
      ) : undefined}
    </Listed>
  )
}

/** A skill's `SKILL.md`, folded under its description, in the popup too: it is none of what the agent has until it uses the skill, and all of them are long. */
function SkillFile({ file }: { file: string }) {
  const line = (
    <>
      <Code>SKILL.md</Code>
      <span className="text-muted-foreground"> (agent reads it only when it uses the skill)</span>
    </>
  )
  return (
    <ul className="not-first:mt-2">
      <Listed line={line} folds>
        <SkillText file={file} />
      </Listed>
    </ul>
  )
}

/** What the `SKILL.md` the run's log kept as `file` says, whole, as it was for the run: the page is sent it only now that it is opened. */
function SkillText({ file }: { file: string }) {
  const { projectId, agentId } = useContext(CallRun) ?? {}
  const [read, setRead] = useState<{ text: string | null } | 'failed'>()
  useEffect(() => {
    if (projectId === undefined || agentId === undefined) return
    let gone = false
    onSkillFile(projectId, agentId, file).then(
      text => void (gone || setRead({ text })),
      () => void (gone || setRead('failed')),
    )
    return () => void (gone = true)
  }, [projectId, agentId, file])
  if (read === undefined) {
    return (
      <div role="status" aria-label="Loading SKILL.md" className="flex h-5 items-center">
        <Dots />
      </div>
    )
  }
  if (read === 'failed') return <div className="text-danger">Could not load it.</div>
  return read.text === null ? <div className="text-muted-foreground">Not on this computer.</div> : <SentWords text={read.text.trim()} />
}

/** One of the categories of what the agent was given: its name on a band, and room between it and the one before. */
function SentCategory({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section aria-label={name} className="group/category not-first:mt-4">
      <h4 className="border-b border-border bg-muted px-3 py-2 text-sm font-semibold text-foreground select-none group-not-first/category:border-t">{name}</h4>
      <div className="divide-y divide-border">{children}</div>
    </section>
  )
}

/** One part of what the agent was given, under who put it there (`name`: its package), or what it is (`note`: more on that). */
function SentPart({ label, name, note, children }: { label: string; name?: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={name !== undefined ? `${label} ${name}` : label} className="px-3 py-2">
      <h5 className="select-none">
        <span className="font-medium">{label}</span>
        {name !== undefined && (
          <>
            {' '}
            <Code>{name}</Code>
          </>
        )}
        {note !== undefined && ` (${note})`}
      </h5>
      <div className="mt-1 text-foreground">{children}</div>
    </section>
  )
}

/** The words of a part, as they were sent. */
function SentWords({ text }: { text: string }) {
  return <pre className="font-mono break-words whitespace-pre-wrap">{text}</pre>
}

/** The text the agent was sent, whole. */
const sentText = (sent: SentPrompt): string => [...(sent.words !== undefined ? [sent.words] : []), ...sent.injected.map(part => part.text)].join('\n\n')

// The scheduler's message: a comment, a red check, a conflict or a new issue from GitHub, as it started the session,
// went on with an ended one, or was handed to one at work. In its bubble each thing it brought
// (`news`), a thin line between two: a small grey line of who, what and where, the place a link, then their words;
// GitHub's red checks and conflict of a thread under one line, each with its red or yellow mark. The queue's entry a
// session works stands the same way, under "From the queue"; what another automation's check listed (the tickets
// /plan-tickets queues a plan for), under a line saying what the list is, each entry on its own line.
// What was written for the agent around them is not in the bubble. Under it one line says the scheduler ran its
// automation's command (`command`, without its slash), or started the session with it (`started`), "Scheduler" alone
// for a message of no command; a press on it opens the whole text the agent was sent (`sent`), and its time shows
// beside it on hover. A text not read as such things is shown as it was sent (`text`); none when it is the command.
// Words the agent was handed before and has not cleared, said again as its ended session is woken for them, are not in
// the bubble: the session's Owed on GitHub list names them. A wake for them alone has no bubble, and its line says so:
// "Scheduler reminded about a comment still owed".

export function SchedulerMessage({ news, text, sent, command, projectId, at, started, fresh = false }: { news: SchedulerNews | undefined; text: string; sent: SentPrompt | undefined; command: string | undefined; projectId?: string | undefined; at?: string | undefined; started: boolean; fresh?: boolean }) {
  const [open, setOpen] = useState<Opened>()
  const press = (panel: Opened) => () => setOpen(now => (now === panel ? undefined : panel))
  const items = news?.items.filter(item => item.kind !== 'owed') ?? []
  const owed = (news?.items.length ?? 0) - items.length
  return (
    <div className={`group/prompt flex min-w-0 flex-1 flex-col items-end font-sans text-foreground ${fresh ? 'bubble-in' : ''}`}>
      {news !== undefined ? (
        items.length > 0 && (
          <div role="group" aria-label="Message from the scheduler" className="flex max-w-[85%] min-w-0 flex-col divide-y divide-border rounded-lg bg-(--sent) px-4">
            {items.map((item, at) => (item.kind === 'queued' ? <QueuedItemView key={at} item={item} projectId={projectId} /> : item.kind === 'listed' ? <ListedItemView key={at} item={item} projectId={projectId} /> : <NewsItemView key={at} item={item} />))}
          </div>
        )
      ) : (
        text.trim() !== `/${command}` && <MessageBox text={text} label="Message from the scheduler" />
      )}
      <div className="mt-1 flex min-h-6 max-w-full flex-wrap items-center justify-end gap-x-2 pr-1 text-muted-foreground">
        <div className={cn('flex items-center gap-2 text-xs transition-opacity', open !== 'change' && 'opacity-0 focus-within:opacity-100 group-hover/prompt:opacity-100 pointer-coarse:opacity-100')}>
          {sent?.change !== undefined && (
            <OpensPanel open={open === 'change'} onPress={press('change')}>
              Context changed
            </OpensPanel>
          )}
          {at !== undefined && <SaidAt at={at} />}
          {sent !== undefined && <CopyMessage text={sentText(sent)} />}
        </div>
        <button type="button" onClick={press('sent')} aria-expanded={open === 'sent'} title="The whole text the agent was sent" className="flex items-center gap-1.5 text-xs whitespace-nowrap hover:text-foreground">
          <CalendarClock aria-hidden className="size-3.5 shrink-0" />
          {news !== undefined && items.length === 0 ? (
            <span>Scheduler reminded about {owed === 1 ? 'a comment' : `${owed} comments`} still owed</span>
          ) : (
            <span>
              {started ? 'Scheduler started this session' : 'Scheduler'}
              {command !== undefined && (
                <>
                  {started ? ' with ' : ' ran '}
                  <span className="font-mono">/{command}</span>
                </>
              )}
            </span>
          )}
          <OpenChevron open={open === 'sent'} className="size-3.5 shrink-0" />
        </button>
      </div>
      <div className="flex w-full max-w-[85%] min-w-0">
        {open === 'sent' && sent !== undefined && <SentPanel sent={sent} label="Message from the scheduler" />}
        {open === 'change' && sent?.change !== undefined && <ChangePanel change={sent.change} />}
      </div>
    </div>
  )
}

/** One thing the scheduler brought: its small grey line, then its words. */
function NewsItemView({ item }: { item: Exclude<NewsItem, { kind: 'owed' | 'queued' | 'listed' }> }) {
  const place = item.place.url ? (
    <a href={item.place.url} target="_blank" rel="noreferrer" title={item.place.path} className="min-w-0 truncate hover:text-foreground hover:underline">
      {item.place.label}
    </a>
  ) : (
    <span className="min-w-0 truncate" title={item.place.path}>
      {item.place.label}
    </span>
  )
  const body = item.kind === 'words' ? item.body : item.kind === 'pushed' ? `[${item.sha}](${item.url}) ${item.headline}` : undefined
  return (
    <div className="py-3">
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        {item.kind === 'github' || item.kind === 'changed' || (item.kind === 'merged' && item.login === undefined) ? (
          <>
            <GitHubMark className="size-4 shrink-0" />
            <span className="shrink-0">{item.kind === 'changed' ? 'Changed on GitHub ·' : item.kind === 'merged' ? 'Merged on GitHub ·' : 'GitHub'}</span>
          </>
        ) : item.kind === 'merged' ? (
          <>
            <img src={`https://github.com/${item.login}.png?size=32`} alt="" className="size-4 shrink-0 rounded-full" />
            <span className="shrink-0">@{item.login} merged</span>
          </>
        ) : (
          <>
            <img src={`https://github.com/${item.login}.png?size=32`} alt="" className="size-4 shrink-0 rounded-full" />
            <span className="shrink-0">
              @{item.login} {item.kind === 'pushed' ? 'pushed to' : item.kind === 'issue' ? 'opened' : item.did}
            </span>
          </>
        )}
        {place}
      </div>
      {body !== undefined && body !== '' && <NewsWords text={body} />}
      {/* An issue's title, as GitHub shows it: plain words. */}
      {(item.kind === 'issue' || item.kind === 'changed' || item.kind === 'merged') && <div className="mt-1 text-chat [overflow-wrap:anywhere]">{item.title}</div>}
      {item.kind === 'merged' &&
        item.tickets.map((ticket, at) => (
          <div key={at} className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            Closes the ticket {ticket}
          </div>
        ))}
      {item.kind === 'github' && (
        <ul className="mt-1 flex flex-col gap-0.5">
          {item.lines.map((line, at) => (
            <li key={at} className="flex items-start gap-1.5">
              {/* A red check is red, a conflict yellow: centered on the first line of its words, a line of the chat's text (`1lh` of its size, not of the bubble's small one). */}
              <span className="flex h-[1lh] shrink-0 items-center text-chat">{line.what === 'check' ? <CircleX aria-label="Failed" className="size-3.5 text-danger" /> : <TriangleAlert aria-label="Conflict" className="size-3.5 text-warning" />}</span>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <Markdown text={line.text} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A queued link, `[title](target)`, at the start of an entry, as the queue writes one. */
const QUEUED_LINK = /^\[([^\]]+)\]\(([^)\s]+)\)/

/**
 * Entries of a list a check printed, each by its title, as the Queue page names one: a queued link's text, else what
 * the page that shows the file it names calls it (a ticket's title), else its words. A link to that page, or to the
 * address it was queued with.
 */
function EntryTitles({ entries, projectId, remember }: { entries: readonly string[]; projectId: string | undefined; remember: string }) {
  const paths = entries.map(pathsIn)
  const names = useFileNames(projectId !== undefined ? [{ projectId, paths: [...new Set(paths.flat())] }] : [], remember)
  return entries.map((entry, at) => {
    const link = QUEUED_LINK.exec(entry)
    const named = projectId !== undefined ? paths[at]!.map(path => names(projectId, path)).find(name => name !== undefined) : undefined
    const title = link?.[1] ?? named?.title ?? entry
    const address = link !== null && /^https?:\/\//.test(link[2]!) ? link[2] : undefined
    return (
      <div key={at} className="text-chat [overflow-wrap:anywhere]">
        {address !== undefined ? (
          <a href={address} target="_blank" rel="noreferrer" className="focus-ring rounded-sm hover:underline">
            {title}
          </a>
        ) : named !== undefined ? (
          <a href={named.href} onClick={inPlace(named.open)} className="focus-ring rounded-sm hover:underline">
            {title}
          </a>
        ) : (
          title
        )}
      </div>
    )
  })
}

/** The queue's entry the session works, by its title ({@link EntryTitles}). Under it, how many more entries wait. */
function QueuedItemView({ item, projectId }: { item: Extract<NewsItem, { kind: 'queued' }>; projectId: string | undefined }) {
  return (
    <div className="py-3">
      <div className="mb-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <ListTodo aria-hidden className="size-4 shrink-0" />
        From the queue
      </div>
      <EntryTitles entries={[item.entry]} projectId={projectId} remember="chat:queued" />
      {(item.more > 0 || item.cut) && (
        <div className="mt-0.5 text-xs text-muted-foreground">
          {item.cut ? 'More wait' : item.more === 1 ? '1 more waits' : `${item.more} more wait`} in the queue
        </div>
      )}
    </div>
  )
}

/** What another automation's check listed: a line saying what the list is, then each entry by its title ({@link EntryTitles}). */
function ListedItemView({ item, projectId }: { item: Extract<NewsItem, { kind: 'listed' }>; projectId: string | undefined }) {
  return (
    <div className="py-3">
      <div className="mb-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <ListTodo aria-hidden className="size-4 shrink-0" />
        {item.what}
      </div>
      <div className="flex flex-col gap-0.5">
        <EntryTitles entries={item.entries} projectId={projectId} remember="chat:listed" />
      </div>
      {item.cut && <div className="mt-0.5 text-xs text-muted-foreground">More were listed</div>}
    </div>
  )
}

/** A thing's words, as Markdown: a long one cut short, with "Show more" under it, as the person's message is. */
function NewsWords({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const tall = isTall(text)
  return (
    <div className="mt-1">
      <div className={cn('[overflow-wrap:anywhere]', tall && !open && PROMPT_CUT)}>
        <Markdown text={text} />
      </div>
      {tall && (
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="mt-1 text-xs text-muted-foreground hover:text-foreground">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  )
}

/** Who sent a message, over it and on its card in the jump list: their picture and name, as GitHub has them. OpenAgent is named by why it sent it. */
export function SentBy({ by, className }: { by: By; className?: string }) {
  const avatar = byOpenAgent(by) ? undefined : by.avatar
  return (
    <div className={cn('flex items-center gap-1.5 text-xs text-muted-foreground', className)} title={byOpenAgent(by) ? undefined : `@${by.login}`}>
      {avatar !== undefined && <img src={avatar} alt="" className="size-4 rounded-full" />}
      <span>{capitalized(whoWords(by))}</span>
    </div>
  )
}
