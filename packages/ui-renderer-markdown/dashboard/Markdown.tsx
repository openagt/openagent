import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Check, Copy, Folder, ImageIcon, ImageOff, Info, Lightbulb, MessageSquareWarning, OctagonAlert, Terminal, TriangleAlert, WrapText, type LucideIcon } from 'lucide-react'
import {
  Checkbox,
  ColouredLines,
  CopyButton,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FileIcon,
  FileLinks,
  ImageFiles,
  ImageViewer,
  IssueLinks,
  ModuleBlock,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  addressIn,
  cn,
  languageOfFence,
  useHighlightedIn,
  type UiMarkdownProps,
} from '@openagt/ui/module'
import { pageText } from './page-text.js'
import { asCsv, asHtml, tableImage, tableRows } from './table-copy.js'
// OpenAgent's own marks of the agent providers, which a pull request's first line opens with: drawn
// from these files, built into the module, never fetched from where the line points.
import claudeMark from '@openagt/github/assets/claude.svg'
import codexDarkMark from '@openagt/github/assets/codex-dark.svg'
import codexLightMark from '@openagt/github/assets/codex-light.svg'
import opencodeDarkMark from '@openagt/github/assets/opencode-dark.svg'
import opencodeLightMark from '@openagt/github/assets/opencode-light.svg'

// A tiny, dependency-free Markdown renderer for an agent's replies, the surfaced PLAN/TODO docs
// and the agent's pushed views (#441), and for every other text in markdown the dashboard shows:
// its `ui.render` of the `markdown` kind (#2394). Builds React nodes (never injects HTML), so agent-written
// content can't smuggle markup. Handles what that content uses: headings, bullet, numbered and
// task lists (one inside another too), quotes, rules, fenced/inline code, bold/italic, links
// (#948 — plans and summaries carry PR/issue URLs the reader wants to click; http(s) only, so no
// javascript: smuggling), and pipe tables (#869 — an agent comparing options or listing files
// reaches for one, and it rendered as raw pipes). Anything else falls through as a paragraph.
// The `compact` look shrinks everything a notch (text-xs, smaller headings) so a reply reads at the
// density of the surrounding event log rather than a full document. The `chat` look, the default,
// is set as T3 Code sets an answer, at the chat's sizes (`text-chat`, theme.css): its blocks 0.65rem
// apart, a code block as wide as the answer under a strip that names its language, a table ruled
// under each row with a button that copies it.
//
// The `document` look is for a file read as a page (the Files pane's Markdown, a workspace doc), set as
// Claude Code on the web's file preview sets one: the lines of a paragraph wrapped in its source
// are one paragraph, headings are larger with room above them, a table is a bordered card that
// scrolls sideways, a code block names its language and scrolls rather than wraps. Without it,
// each line is its own paragraph, as a reply in the chat means its lines. The `page` look is a
// document inside a dashboard page (a ticket, its plan): a document's headings, in the page's own
// font, its code wrapped to the page. The `inline` look draws one line's marks only.
//
// `fade` is for the message being written: each block of it comes in out of nothing as it starts
// (`[data-streaming]`, tailwind.css), as T3 Code's does; its words are there as they arrive.
//
// An image in the text is drawn as `Picture` says: one this computer kept (`images`) as itself, one
// of OpenAgent's own marks from the module's own file, one elsewhere on the web as a chip that
// loads it on a click, and in what a person typed (`typed`), as they wrote it.
export function Markdown({ text, look = 'chat', fade = false, images, typed = false }: UiMarkdownProps) {
  const page = look === 'page'
  const document = look === 'document' || page
  const shown = useMemo(() => ({ images, typed, asWritten: typed || look === 'inline', page: document }), [images, typed, look, document])
  // One line said by a tool (a check's problem, a hook's refusal): what it puts in backticks is code, and an address is a link.
  if (look === 'inline') return <Shown.Provider value={shown}>{inline(text)}</Shown.Provider>
  const source = text.replace(/\r\n/g, '\n')
  const blocks = renderBlocks((document ? pageText(source) : source).split('\n'), { compact: look === 'compact', document, wrap: page, chat: look === 'chat', typed })
  return (
    <Shown.Provider value={shown}>
      <div data-markdown data-streaming={fade ? '' : undefined} onDoubleClick={selectCode} className={LOOK_CLASS[look]}>
        {blocks}
      </div>
    </Shown.Provider>
  )
}

/**
 * How the text's images are drawn: those kept on this computer, by their address as written, and
 * whether a person typed the text. `asWritten`: its backslashes are its own (typed by a person, or a
 * tool's line), where in Markdown one before a sign says the sign is no mark. `page`: the text is a file's,
 * whose HTML is there to set it; in a reply a tag is most often what the reply is about.
 */
const Shown = createContext<{ images?: Readonly<Record<string, string>> | undefined; typed: boolean; asWritten: boolean; page: boolean }>({ typed: false, asWritten: false, page: false })

/** A double click on a name in code selects the whole of it, where the browser's own stops at a `/`, a `.` or a `-`. */
function selectCode(event: MouseEvent<HTMLElement>) {
  const code = event.target instanceof Element ? event.target.closest('[data-inline-code]') : null
  if (code) getSelection()?.selectAllChildren(code)
}

/** Each look's type and room between its blocks. */
const LOOK_CLASS = {
  chat: 'space-y-[0.65rem] text-chat text-foreground [&_strong]:font-bold',
  compact: 'space-y-1.5 text-xs leading-relaxed',
  document: 'space-y-3 font-serif text-base',
  page: 'space-y-2.5 text-sm leading-[22px]',
} as const

/** How the text is set: a notch smaller (`compact`), as a page (`document`), its code wrapped rather than scrolled (`wrap`), or as an answer in the chat (`chat`); and whether a person typed it (`typed`). */
interface Look {
  compact: boolean
  document: boolean
  wrap?: boolean
  chat?: boolean
  typed?: boolean
}

/** The colour of one line of a `diff` block: what was added, what was removed, and where in the file. */
function diffLineClass(line: string): string | undefined {
  if (line.startsWith('+') && !line.startsWith('+++')) return 'text-success'
  if (line.startsWith('-') && !line.startsWith('---')) return 'text-danger'
  if (line.startsWith('@@')) return 'text-muted-foreground'
  return undefined
}

/**
 * A fenced block as the module that draws its language draws it (`ui.render`: a mermaid block's
 * diagram), in that module's slot; else as code, a block of content a module shows elsewhere too
 * (the chat leaves those out where they are shown). Drawn both when its closing fence arrives and
 * when the doc ends mid-fence.
 */
function FencedBlock({ chat = false, ...props }: { lines: string[]; language: string; document: boolean; wrap?: boolean; chat?: boolean }) {
  return <ModuleBlock language={props.language} content={props.lines.join('\n')} otherwise={chat ? <ChatCodeBlock lines={props.lines} language={props.language} /> : <CodeBlock {...props} />} />
}

/**
 * A fenced-code block, drawn both when its closing fence arrives and when the doc ends mid-fence.
 * A block fenced as `diff` has its added and removed lines coloured, as the changed-lines counts
 * are; a block of a language the dashboard knows is coloured in the chat's own colours
 * (`highlight.tsx`), as Claude Code on the web colours one; until its grammar is loaded, and for a
 * language it does not know, the text is plain.
 *
 * A card, as Claude Code on the web sets one: a box a level above the page with the copy button in its corner,
 * its lines wrapped to the box rather than cut at its edge, and no strip naming the language. Code
 * is the one thing in an answer a reader takes somewhere else, and selecting it by hand is where
 * that went wrong.
 */
/** The lines of a fenced block: a `diff`'s added and removed lines coloured, a known language's in the chat's colours, else plain. */
function CodeLines({ lines, language }: { lines: string[]; language: string }) {
  const text = lines.join('\n')
  const coloured = useHighlightedIn(text, language === 'diff' ? undefined : languageOfFence(language))
  if (language === 'diff') {
    return (
      <>
        {lines.map((line, i) => (
          <span key={i} className={diffLineClass(line)}>
            {i < lines.length - 1 ? `${line}\n` : line}
          </span>
        ))}
      </>
    )
  }
  return coloured ? <ColouredLines lines={coloured} /> : <>{text}</>
}

/** A press of the strip over a code block: 24px, its icon 12px, as T3 Code's. */
const STRIP_BUTTON = 'flex size-6 items-center justify-center rounded-lg p-0 text-muted-foreground hover:bg-foreground/5 hover:text-foreground'

/** The languages a shell runs: their strip shows a terminal, as T3 Code's does, and no word. */
const SHELLS = new Set(['bash', 'sh', 'zsh', 'shell'])

/**
 * A fenced block in an answer, as T3 Code sets one: as wide as the answer, a faint surface with no
 * edge, and over its lines a strip that names its language (`text` for one fenced as none; a
 * terminal for a shell's, its name said to a screen reader) and holds two presses: wrap its lines to the box, on at first, or keep them whole and scroll, and copy it.
 */
function ChatCodeBlock({ lines, language }: { lines: string[]; language: string }) {
  const [wrap, setWrap] = useState(true)
  return (
    <div dir="ltr" data-language={language || 'text'} className="w-full max-w-full rounded-lg border border-transparent bg-foreground/[0.035]">
      {/* No part of what is selected across the block: "js" is no line of the answer. */}
      <div className="flex items-center justify-between gap-2 pt-1.5 pr-1.5 pl-3 select-none">
        {SHELLS.has(language) ? (
          <Terminal role="img" aria-label={language} className="size-3 chat-label" />
        ) : (
          <span className="font-mono text-[11px] leading-4 chat-label">{language || 'text'}</span>
        )}
        <span className="flex items-center gap-0.5">
          <button type="button" aria-label="Wrap the lines" aria-pressed={wrap} onClick={() => setWrap(!wrap)} className={cn(STRIP_BUTTON, wrap && 'bg-foreground/[0.03] text-foreground')}>
            <WrapText className="size-3" aria-hidden />
          </button>
          <CopyButton text={lines.join('\n')} label="Copy the code" className={STRIP_BUTTON} />
        </span>
      </div>
      <pre className={cn('overflow-x-auto px-[0.9rem] py-[0.8rem] font-mono text-chat-code', wrap ? '[overflow-wrap:anywhere] whitespace-pre-wrap' : 'whitespace-pre')}>
        <code>
          <CodeLines lines={lines} language={language} />
        </code>
      </pre>
    </div>
  )
}

function CodeBlock({ lines, language, document, wrap = false }: { lines: string[]; language: string; document: boolean; wrap?: boolean }) {
  const text = lines.join('\n')
  // In a page, as Claude Code on the web's file preview sets one: as wide as the text, the language
  // it was fenced as beside the copy button, and its lines kept whole, the box scrolling sideways.
  const box = (
    // A surface a level above the page; its copy press shows under the pointer and the keyboard, always on touch.
    <div dir="ltr" className={cn('group/code relative max-w-full rounded-md border border-hairline bg-card', document ? 'w-full' : 'w-fit min-w-40')}>
      <div className="absolute top-2 right-2 flex items-center gap-2 transition-opacity focus-within:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/code:opacity-100">
        {document && language !== '' && <span className="text-xs text-muted-foreground select-none">{language}</span>}
        <CopyButton text={text} label="Copy the code" />
      </div>
      <pre className={cn('py-3 pl-4 text-chat-code', document && !wrap ? 'overflow-x-auto pr-20 whitespace-pre' : cn(document ? 'pr-20' : 'pr-12', 'break-words whitespace-pre-wrap'))}>
        <code>
          <CodeLines lines={lines} language={language} />
        </code>
      </pre>
    </div>
  )
  // In a page, room above and below: a block set between a list's lines does not run into them.
  return wrap ? <div className="py-2">{box}</div> : box
}

/** A pipe-table row's cells, outer empties dropped (`| a | b |` -> ['a', 'b']); a `\|` is a pipe of the cell's own. */
function tableCells(row: string): string[] {
  const cells = row.trim().split(/(?<!\\)\|/)
  if (cells[0]?.trim() === '') cells.shift()
  if (cells[cells.length - 1]?.trim() === '') cells.pop()
  return cells.map(c => c.trim().replaceAll('\\|', '|'))
}

/** The GFM header separator (`| --- | :-: |`), which is what makes pipe rows a table. */
function isTableSeparator(row: string): boolean {
  return tableCells(row).length > 0 && tableCells(row).every(c => /^:?-+:?$/.test(c))
}

/** How each column is set, off the separator's colons: `:-:` in the middle, `--:` at the end, any other at the start. */
function tableAlign(separator: string): string[] {
  return tableCells(separator).map(c => (!c.endsWith(':') ? 'text-start' : c.startsWith(':') ? 'text-center' : 'text-end'))
}

/** A line with the tabs of its indent as spaces, a tab counting as one list level. */
function spaced(line: string): string {
  return line.replace(/^[ \t]*/, indent => indent.replace(/\t/g, '    '))
}

function indentOf(line: string): number {
  return /^ */.exec(spaced(line))![0].length
}

/** A line without the first `columns` of its indent; the rest of the line is left as written. */
function cutIndent(line: string, columns: number): string {
  let at = 0
  for (let cut = 0; at < line.length; at++) {
    const width = line[at] === ' ' ? 1 : line[at] === '\t' ? 4 : 0
    if (width === 0 || cut + width > columns) break
    cut += width
  }
  return line.slice(at)
}

/** A line that starts a list item: its indent, whether it is numbered (and its number), and its text. */
function listMarker(line: string): { indent: number; ordered: boolean; start: number; text: string } | null {
  const bullet = /^[ \t]*[-*]\s+(.*)$/.exec(line)
  if (bullet) return { indent: indentOf(line), ordered: false, start: 1, text: bullet[1]! }
  const numbered = /^[ \t]*(\d{1,3})[.)]\s+(.*)$/.exec(line)
  if (numbered) return { indent: indentOf(line), ordered: true, start: Number(numbered[1]), text: numbered[2]! }
  return null
}

/**
 * `---`, `***` or `___` alone on a line (or `- - -`): a rule between two parts of the text. Evenly
 * written only, so the first characters of a bullet that opens in bold (`* **`) are no rule while
 * the reply is still being written.
 */
function isRule(line: string): boolean {
  return /^\s*(?:([-*_])\1{2,}|([-*_])(?: \2){2,})\s*$/.test(line)
}

/**
 * The marks a line opens a fenced block with, three or more backticks or `~`, and the language after
 * them; undefined for any other line, one that closes its backticks itself (code in a sentence) too.
 */
function fenceOf(line: string): { marks: string; language: string } | undefined {
  const fence = /^\s*(`{3,}(?!.*`)|~{3,})\s*([\w+#-]*)/.exec(line)
  return fence ? { marks: fence[1]!, language: fence[2]!.toLowerCase() } : undefined
}

/**
 * Whether a line closes the block that `marks` opened: as many of the same at least, alone on the
 * line. So a block of four backticks holds one of three whole, as a text about markdown writes it.
 */
function closesFence(line: string, marks: string): boolean {
  const alone = line.trim()
  return alone.length >= marks.length && alone === marks[0]!.repeat(alone.length)
}

/**
 * GitHub's callouts, a quote whose first line is `[!NOTE]` alone: each kind's name, mark and colour.
 * Its own purple for Important is the colour of a merged pull request here, so that one has the text's.
 */
const CALLOUTS: Record<string, { name: string; icon: LucideIcon; words: string; edge: string }> = {
  note: { name: 'Note', icon: Info, words: 'text-info', edge: 'border-info' },
  tip: { name: 'Tip', icon: Lightbulb, words: 'text-success', edge: 'border-success' },
  important: { name: 'Important', icon: MessageSquareWarning, words: 'text-foreground', edge: 'border-foreground' },
  warning: { name: 'Warning', icon: TriangleAlert, words: 'text-warning', edge: 'border-warning' },
  caution: { name: 'Caution', icon: OctagonAlert, words: 'text-danger', edge: 'border-danger' },
}

/** How deep a quote in a quote or a list in a list is still drawn as one: past it the lines are plain text, so no text can nest without end. */
const MAX_DEPTH = 12

/**
 * Where the list that starts at `from` ends: the index of the first line past it. A list is its
 * items, what is indented under them (a list inside the list, a code block, more text), and the
 * blank lines between two items, which do not end it. A code block opened under an item, or on its
 * own line, is the item's up to its closing fence, however its lines are indented.
 */
function listEnd(lines: string[], from: number): number {
  const first = listMarker(lines[from]!)!
  const base = first.indent
  let end = from + 1
  let marks = fenceOf(first.text)?.marks
  for (let i = from + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (marks !== undefined) {
      if (closesFence(line, marks)) marks = undefined
      end = i + 1
      continue
    }
    if (!line.trim()) continue
    const under = indentOf(line) >= base + 2
    const marker = isRule(line) ? null : listMarker(line)
    if (!under && !marker) break
    marks = fenceOf(marker?.text ?? line)?.marks
    end = i + 1
  }
  return end
}

/** One list's lines as its items; a change from bullets to numbers at the list's own level starts the next list. */
function renderList(lines: string[], look: Look, depth: number, key: number): ReactNode[] {
  const { compact } = look
  const lists: ReactNode[] = []
  const first = listMarker(lines[0]!)!
  let ordered = first.ordered
  let start = first.start
  // The number the item was written with, and the one the list has come to: a number left out stays out
  // (`1. 3. 4.`), as whoever answers "do 3" means the one they read.
  let number = start
  let next = start
  let items: ReactNode[] = []
  let text: string | null = null
  let under: string[] = []
  // How far the lines under the item are indented: what is cut off them. A code block's own lines
  // do not count: the code between its fences is cut together, by what the least indented of its
  // lines allows, so it keeps its shape.
  let margin = Infinity
  // The marks of the block being read, and the lines of the item's blocks: from the one after the
  // opening fence up to its closing fence, or the item's end.
  let marks: string | undefined
  let fences: { from: number; to?: number }[] = []

  const closeItem = () => {
    if (text === null) return
    marks = undefined
    const task = /^\[([ xX])\]\s+(.*)$/.exec(text)
    const cuts = under.map(() => margin)
    for (const { from, to = under.length } of fences) {
      // The fence's own two lines are cut as any line under the item; the code between them together.
      let least = margin
      for (let i = from; i < to; i++) if (under[i]!.trim()) least = Math.min(least, indentOf(under[i]!))
      for (let i = from; i < to; i++) cuts[i] = least
    }
    const nested = under.length > 0 ? renderBlocks(under.map((l, i) => cutIndent(l, cuts[i]!)), look, depth + 1) : null
    items.push(
      task ? (
        <li key={items.length} className="list-none -ms-4 flex items-start gap-2">
          {/* The page's own checkbox, in the theme's primary colour, never the browser's. */}
          <Checkbox checked={task[1]!.toLowerCase() === 'x'} readOnly aria-label={task[1]!.toLowerCase() === 'x' ? 'Done' : 'To do'} className="mt-[3px]" />
          {nested ? (
            <div className="min-w-0 space-y-1">
              <TaskWords done={task[1]!.toLowerCase() === 'x'} text={task[2]!} />
              {nested}
            </div>
          ) : (
            <TaskWords done={task[1]!.toLowerCase() === 'x'} text={task[2]!} />
          )}
        </li>
      ) : (
        <li key={items.length} value={ordered && number > next ? number : undefined} className={nested ? 'space-y-1' : undefined}>
          {inlineLines(text)}
          {nested}
        </li>
      ),
    )
    next = Math.max(next, number) + 1
    text = null
    under = []
    margin = Infinity
    fences = []
  }
  // In an answer, as T3 Code sets a list: its words 20px in, 4px between two items. In a page, as
  // Claude Code on the web's file preview sets one: 35px in, 3px between two items, and twice the room under it.
  const set = look.chat ? 'ps-5 space-y-1' : cn(compact ? 'ms-6 space-y-1 [&>li]:ps-1' : 'ms-7 space-y-[3px] [&>li]:ps-[7px]', !compact && depth === 0 && '[&:not(:last-child)]:mb-[21px]')
  const closeList = () => {
    closeItem()
    if (items.length === 0) return
    lists.push(
      ordered ? (
        <ol key={`${key}-${lists.length}`} dir={dirAt(depth)} start={start} className={cn('list-decimal', set)}>
          {items}
        </ol>
      ) : (
        <ul key={`${key}-${lists.length}`} dir={dirAt(depth)} className={cn(depth > 0 ? 'list-[circle]' : 'list-disc', set)}>
          {items}
        </ul>
      ),
    )
    items = []
  }

  for (const [at, line] of lines.entries()) {
    if (marks !== undefined) {
      if (closesFence(line, marks)) {
        fences.at(-1)!.to = under.length
        marks = undefined
      }
      under.push(line)
      continue
    }
    const marker = listMarker(line)
    if (marker && marker.indent < first.indent + 2) {
      if (marker.ordered !== ordered) {
        closeList()
        ordered = marker.ordered
        start = next = marker.start
      }
      closeItem()
      number = marker.start
      text = marker.text
      marks = fenceOf(text)?.marks
      if (marks !== undefined) {
        // A code block opened on the item's own line is the first thing under it.
        margin = marker.indent + line.trimStart().length - text.length
        under.push(' '.repeat(margin) + text)
        fences.push({ from: 1 })
        text = ''
      }
    } else if (look.document && text !== null && under.length === 0 && line.trim() && !startsBlock(line)) {
      // In a page, a line right under the item's own words goes on with them, as a paragraph's does.
      text = `${text.trimEnd()}${lineBreak(lines[at - 1]!)}${line.trim()}`
    } else if (line.trim()) {
      under.push(line)
      margin = Math.min(margin, indentOf(line))
      marks = fenceOf(marker?.text ?? line)?.marks
      if (marks !== undefined) fences.push({ from: under.length })
    } else if (under.length > 0) {
      // A blank line counts only between two lines that are under the item.
      under.push(line)
    }
  }
  closeList()
  return lists
}

/** A tag alone on its line that only lays out what follows: an opening or closing `<p>`, `<div>`, `<picture>`…, or a `<br>`. */
function isLayoutTag(line: string): boolean {
  return /^\s*<\/?(?:p|div|center|picture|source|span|details|summary)\b[^>]*>\s*$/i.test(line) || /^\s*<br\b[^>]*>\s*$/i.test(line)
}

/** A line that starts a block of its own rather than going on with the paragraph above it. */
function startsBlock(line: string): boolean {
  return isLayoutTag(line) || /^\s*<h[1-6]\b/i.test(line) || fenceOf(line) !== undefined || /^\s*\|.*\|\s*$/.test(line) || /^#{1,6}\s/.test(line) || isRule(line) || /^\s*>/.test(line) || listMarker(line) !== null
}

/**
 * What joins a paragraph's line to the next: a space, or a new line where the line ended in two
 * spaces or a backslash, as Markdown breaks a line.
 */
function lineBreak(line: string): string {
  return / {2,}$|\\$/.test(line) ? '\n' : ' '
}

/** A task's words: struck through and dimmed once done, as Claude Code on the web sets them. */
function TaskWords({ done, text }: { done: boolean; text: string }) {
  return <span className={done ? 'text-muted-foreground line-through' : undefined}>{inlineLines(text)}</span>
}

/** A paragraph's text, a line break where its lines were broken (`lineBreak`). */
function inlineLines(text: string): ReactNode {
  if (!text.includes('\n')) return inline(text)
  return text.split('\n').map((line, at) => (
    <Fragment key={at}>
      {at > 0 && <br />}
      {inline(line)}
    </Fragment>
  ))
}

/**
 * A page's table, as Claude Code on the web's file preview sets one: a bordered card, its header
 * row shaded, a line between two rows; its first column kept on one line and the others at least
 * wide enough to read, the card scrolling sideways when the page is narrower than that.
 */
function PageTable({ header, body, align }: { header: string[]; body: string[][]; align: string[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-hairline">
      <table className="min-w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            {header.map((cell, i) => (
              <th key={i} dir="auto" className={cn('border-b border-hairline bg-muted px-3 py-2 font-semibold', align[i] ?? 'text-start')}>
                {inline(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((cells, r) => (
            <tr key={r}>
              {header.map((_, c) => (
                <td key={c} dir="auto" className={cn('px-3 py-2 align-top', align[c], r > 0 && 'border-t border-hairline', c === 0 ? 'whitespace-nowrap' : 'min-w-40')}>
                  {inline(cells[c] ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * A reply's table: rows ruled under, as wide as the reply, scrolling sideways when it is wider. Its
 * elements, not a component of its own: the words of a message being written fade in through
 * the elements they are in (`wordsIn`), which a component's would hide.
 */
function replyTable(header: string[], body: string[][], align: string[], look: Look, key: number): ReactNode {
  const { compact, chat } = look
  // As T3 Code sets a cell: 0.75rem at its sides, none at the table's own, and a faint rule under every row.
  const cell = chat ? 'border-b border-foreground/5 px-3 align-top first:pl-0 last:pr-0' : cn('border-b border-hairline align-top', compact ? 'py-1 pr-3' : 'py-2 pr-6')
  const table = (
    <div key={key} className="overflow-x-auto">
      <table className={cn('w-full border-collapse', !chat && '[&_tbody_tr:last-child_td]:border-b-0', compact ? 'text-xs' : 'text-sm')}>
        <thead>
          <tr>
            {header.map((text, i) => (
              <th key={i} dir="auto" className={cn(cell, align[i] ?? 'text-start', chat ? 'py-[0.55rem] font-semibold' : 'font-medium')}>
                {inline(text)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((cells, r) => (
            <tr key={r}>
              {header.map((_, c) => (
                <td key={c} dir="auto" className={cn(cell, align[c], chat && 'max-w-96 py-[0.45rem] break-words')}>
                  {inline(cells[c] ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
  if (!chat) return table
  return (
    <div key={key} data-reply-table>
      {table}
      {/* Under the table, at its end, as T3 Code's: a menu of the ways to take it elsewhere. */}
      <div className="flex justify-end pt-1">
        <TableCopy />
      </div>
    </div>
  )
}

/** What each way of copying a table puts on the clipboard, by the type it is pasted as. */
const COPIES: { label: string; items: (table: HTMLTableElement) => Record<string, string | Promise<Blob>> }[] = [
  { label: 'Copy as CSV', items: table => ({ 'text/plain': asCsv(tableRows(table)) }) },
  // The markup both as a table to a rich text and as its words to a plain one.
  { label: 'Copy as HTML', items: table => ({ 'text/html': asHtml(tableRows(table)), 'text/plain': asHtml(tableRows(table)) }) },
  // The picture is drawn while the clipboard waits, so the press is still what lets it be written.
  { label: 'Copy as PNG', items: table => ({ 'image/png': tableImage(table) }) },
]

/**
 * The copy press under a reply's table, as T3 Code's: it opens a small menu, CSV, HTML or a PNG of
 * the table as it is drawn, and a check for a beat once the clipboard has it.
 */
function TableCopy() {
  const press = useRef<HTMLButtonElement>(null)
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = (items: (table: HTMLTableElement) => Record<string, string | Promise<Blob>>) => {
    const table = press.current?.closest('[data-reply-table]')?.querySelector('table')
    if (!table || !navigator.clipboard?.write) return
    const parts = Object.entries(items(table)).map(([type, part]) => [type, typeof part === 'string' ? new Blob([part], { type }) : part] as const)
    void navigator.clipboard.write([new ClipboardItem(Object.fromEntries(parts))]).then(
      () => {
        setCopied(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => setCopied(false), 1500)
      },
      () => undefined,
    )
  }
  const Icon = copied ? Check : Copy
  const label = copied ? 'Copied' : 'Copy the table'
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger render={<button ref={press} type="button" aria-label={label} className={cn(STRIP_BUTTON, copied && 'text-success')} />} />}>
          <Icon className="size-3" aria-hidden />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-40">
        {COPIES.map(({ label, items }) => (
          <DropdownMenuItem key={label} onClick={() => copy(items)}>
            {label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The most lines a heading in HTML goes over: a README's title with its picture and its links. */
const HEADING_LINES = 20

/** A heading in HTML that starts at line `at` (`<h1 align="center">…</h1>`): its level, its text, and the line it ends on. In a page it may go over several lines. */
function htmlHeading(lines: string[], at: number, page: boolean): { level: number; text: string; end: number } | undefined {
  const open = /^\s*<h([1-6])\b[^>]*>/i.exec(lines[at]!)
  if (!open) return undefined
  const close = new RegExp(`</h${open[1]}>\\s*$`, 'i')
  const last = Math.min(lines.length, at + (page ? HEADING_LINES : 1))
  for (let end = at; end < last; end++) {
    if (close.test(lines[end]!)) return { level: Number(open[1]), text: lines.slice(at, end + 1).join(' ').slice(open[0].length).replace(close, '').trim(), end }
  }
  return undefined
}

/** A part of a page kept folded (`<details>`) that starts at line `at`: its one line (`<summary>`), its text, and the line it ends on. None where it is never closed. */
function detailsAt(lines: string[], at: number): { summary: string; inner: string[]; open: boolean; end: number } | undefined {
  const start = /^\s*<details\b([^>]*)>/i.exec(lines[at]!)
  if (!start) return undefined
  let deep = 0
  let marks: string | undefined
  for (let end = at; end < lines.length; end++) {
    const line = lines[end]!
    if (marks !== undefined) {
      if (closesFence(line, marks)) marks = undefined
      continue
    }
    marks = fenceOf(line)?.marks
    deep += (line.match(/<details\b/gi)?.length ?? 0) - (line.match(/<\/details>/gi)?.length ?? 0)
    if (deep > 0) continue
    const text = lines.slice(at, end + 1).join('\n').slice(start[0].length).replace(/<\/details>\s*$/i, '')
    const summary = /^\s*<summary\b[^>]*>([^]*?)<\/summary>/i.exec(text)
    return { summary: summary?.[1]!.replace(/\s+/g, ' ').trim() || 'Details', inner: text.slice(summary?.[0].length ?? 0).split('\n'), open: /\bopen\b/i.test(start[1]!), end }
  }
  return undefined
}

/** A heading as a link to it names it (`#deploy` for "Deploy"), as GitHub names one. */
function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

/** A page's heading: larger the higher it is, with room above it, as Claude Code on the web's file preview sets one. */
function Heading({ level, text, page = false }: { level: number; text: string; page?: boolean }) {
  const Tag = `h${Math.min(level, 6)}` as 'h1'
  // Inside a dashboard page, under the page's own title: a step below it, and closer together.
  const size = page
    ? ['text-base font-semibold', 'text-base font-medium', 'text-sm font-semibold', 'text-sm font-medium', 'text-sm font-medium', 'text-sm font-medium'][level - 1]
    : ['text-2xl font-medium', 'text-xl font-medium', 'text-base font-semibold', 'font-semibold', 'font-semibold', 'font-semibold'][level - 1]
  return (
    <Tag dir="auto" data-heading className={cn(size, level > 1 && (page ? 'pt-5 first:pt-0' : 'pt-7 first:pt-0'))}>
      {inline(text)}
    </Tag>
  )
}

/**
 * The way a block's text runs: right to left when its first letter does (Arabic, Hebrew), its bullets
 * and its quote's line on that side too. Each block of the text decides for itself, and what is inside
 * one goes its way. Code always runs left to right, and is not what decides.
 */
const dirAt = (depth: number): 'auto' | undefined => (depth === 0 ? 'auto' : undefined)

function renderBlocks(lines: string[], look: Look, depth = 0): ReactNode[] {
  const { compact, document, wrap = false, chat = false, typed = false } = look
  const blocks: ReactNode[] = []
  let code: { lines: string[]; language: string; marks: string } | null = null
  let table: string[] = []
  let key = 0

  const flushTable = () => {
    if (table.length === 0) return
    const rows = table
    table = []
    // A real table needs the separator as its second row; anything else was just prose
    // with pipes, rendered as the paragraphs it would have been.
    if (rows.length >= 2 && isTableSeparator(rows[1]!)) {
      const header = tableCells(rows[0]!)
      const body = rows.slice(2).map(tableCells)
      const align = tableAlign(rows[1]!)
      blocks.push(document ? <PageTable key={key++} header={header} body={body} align={align} /> : replyTable(header, body, align, look, key++))
    } else {
      for (const row of rows) blocks.push(<p key={key++} dir={dirAt(depth)}>{inline(row)}</p>)
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (code !== null) {
      if (closesFence(line, code.marks)) {
        blocks.push(<FencedBlock key={key++} lines={code.lines} language={code.language} document={document} wrap={wrap} chat={chat} />)
        code = null
      } else code.lines.push(line)
      continue
    }
    const fence = fenceOf(line)
    if (fence) {
      flushTable()
      code = { lines: [], ...fence }
      continue
    }

    // Consecutive `| … |` rows buffer into a table candidate; anything else flushes it. A table's row still being
    // written has no `|` at its end yet.
    if (/^\s*\|.*\|\s*$/.test(line) || (table.length > 1 && /^\s*\|/.test(line))) {
      table.push(line)
      continue
    }
    flushTable()

    // HTML a README lays itself out with: a tag alone on its line that only places what follows
    // (`<p align="center">`, `</div>`, `<br clear="left" />`) is no text; a heading in HTML is a heading.
    const folded = document && depth < MAX_DEPTH ? detailsAt(lines, i) : undefined
    if (folded) {
      blocks.push(
        <details key={key++} dir={dirAt(depth)} open={folded.open}>
          <summary className="cursor-pointer">{inline(folded.summary)}</summary>
          <div className="space-y-3 pt-3 ps-4">{renderBlocks(folded.inner, look, depth + 1)}</div>
        </details>,
      )
      i = folded.end
      continue
    }
    // In what a person typed, it is what they wrote about.
    if (!typed && isLayoutTag(line)) continue
    const asHtml = typed ? undefined : htmlHeading(lines, i, document)
    if (asHtml) i = asHtml.end
    // A `#` that closes the line too is a mark of the heading's, not of its text.
    const heading = asHtml ? ([line, '#'.repeat(asHtml.level), asHtml.text] as const) : /^(#{1,6})\s+(.*?)(?:\s+#+\s*)?$/.exec(line)
    if (heading) {
      const level = heading[1]!.length
      if (document) {
        blocks.push(<Heading key={key++} level={level} text={heading[2]!} page={wrap} />)
        continue
      }
      // As T3 Code sets an answer's headings (`chat-h1`…, theme.css): 20px, 18px, 16px, then the
      // text's size, semibold on tight lines, with 1.25rem above them and 0.5rem under.
      const sizes = compact
        ? ['text-sm', 'text-sm', 'text-xs', 'text-xs', 'text-xs', 'text-xs']
        : ['chat-h1', 'chat-h2', 'chat-h3', 'chat-h4', 'chat-h4', 'chat-h4']
      blocks.push(
        <p key={key++} dir={dirAt(depth)} data-heading className={cn(sizes[level - 1], 'font-semibold', !compact && 'mb-2 text-foreground [&:not(:first-child)]:mt-5')}>
          {inline(heading[2]!)}
        </p>,
      )
      continue
    }

    if (isRule(line)) {
      blocks.push(<hr key={key++} className={cn('border-border', !compact && 'my-3')} />)
      continue
    }

    // A run of `>` lines is one quote, and what it quotes is text like any other.
    if (depth < MAX_DEPTH && /^\s*>/.test(line)) {
      let end = i
      while (end < lines.length && /^\s*>/.test(lines[end]!)) end++
      const quoted = lines.slice(i, end).map(l => l.replace(/^\s*>\s?/, ''))
      i = end - 1
      const callout = CALLOUTS[/^\s*\[!(\w+)\]\s*$/.exec(quoted[0]!)?.[1]?.toLowerCase() ?? '']
      if (callout) {
        const { name, icon: Icon, words, edge } = callout
        blocks.push(
          <div key={key++} dir={dirAt(depth)} role="note" aria-label={name} className={cn('space-y-1.5 border-s-2 ps-4', edge, !compact && 'my-3 ms-2')}>
            <p className={cn('flex items-center gap-1.5 font-medium', words)}>
              <Icon aria-hidden className="size-[1.1em] shrink-0" />
              <span dir="ltr">{name}</span>
            </p>
            {renderBlocks(quoted.slice(1), look, depth + 1)}
          </div>,
        )
        continue
      }
      blocks.push(
        // In a page the quote keeps the text's colour, as Claude Code on the web's file preview sets one; in a reply it is dimmed.
        <blockquote key={key++} dir={dirAt(depth)} className={cn('space-y-1.5 border-s-2 border-border ps-4', document ? 'text-foreground' : 'text-muted-foreground', !compact && 'my-3 ms-2')}>
          {renderBlocks(quoted, look, depth + 1)}
        </blockquote>,
      )
      continue
    }

    if (depth < MAX_DEPTH && listMarker(line)) {
      const end = listEnd(lines, i)
      for (const list of renderList(lines.slice(i, end), look, depth, key++)) blocks.push(list)
      i = end - 1
      continue
    }

    if (!line.trim()) continue
    // In a page, the lines up to a blank one or the start of another block are one paragraph.
    let paragraph = line.trim()
    while (document && i + 1 < lines.length && lines[i + 1]!.trim() && !startsBlock(lines[i + 1]!) && !/^ {0,3}=+\s*$/.test(lines[i + 1]!)) paragraph = `${paragraph}${lineBreak(lines[i]!)}${lines[++i]!.trim()}`
    // A line of `=` or `-` right under them makes them a heading, of the first level or the second.
    const under = document ? /^ {0,3}(=+|-{2,})\s*$/.exec(lines[i + 1] ?? '') : null
    if (under) {
      i++
      blocks.push(<Heading key={key++} level={under[1]!.startsWith('=') ? 1 : 2} text={paragraph.replaceAll('\n', ' ')} page={wrap} />)
      continue
    }
    blocks.push(<p key={key++} dir={dirAt(depth)}>{inlineLines(paragraph)}</p>)
  }
  flushTable()
  if (code !== null) blocks.push(<FencedBlock key={key++} lines={code.lines} language={code.language} document={document} wrap={wrap} chat={chat} />)
  return blocks
}

// Inline spans: `code`, [text](url), **bold**, *italic* or _italic_, ~~struck through~~, bare URLs,
// `#12`. Applied left-to-right, non-overlapping; code wins over the rest so a URL inside backticks
// stays literal, and what bold or italic wraps is read the same way, so a file name in bold is still
// code. A star with a space on its inner side opens or closes nothing, as in Markdown:
// `GIT_AUTHOR_* and GIT_COMMITTER_*` keeps its stars, and an underscore inside a word is the word's
// (`snake_case`). Links render only for http(s) targets. A link to a file path (no scheme:
// `/repo/a.md`, `src/a.ts`) is the file's name as inline code with the path on hover: the browser
// cannot open a file, and the raw `[a.md](/repo/a.md)` read as noise. A file the agent hands over
// (`sandbox:/repo/a.png`) is its picture, else a file's name too. Anything else stays plain text.
const LINK_CLASS = 'text-primary underline underline-offset-2 wrap-anywhere'
// A name in the text (a file, a branch, a command) is on a faint fill, so it stands out from the
// sentence around it, as Claude Code on the web sets one.
const CODE_CLASS = 'rounded-xs border border-transparent bg-foreground/10 box-decoration-clone px-[0.35em] py-[0.1em] code-inline'
// `#12` as a link: the issue or pull request of that number, at the project's git host.
const ISSUE_CLASS = 'whitespace-nowrap rounded-sm bg-primary/10 px-1.5 text-primary hover:bg-primary/15'

function IssueRef({ number }: { number: string }) {
  const page = useContext(IssueLinks)?.(Number(number))
  if (!page) return `#${number}`
  return (
    <a href={page} target="_blank" rel="noreferrer" className={ISSUE_CLASS}>
      #{number}
    </a>
  )
}

/**
 * A name in backticks. One that is a path of a file the text's project has (`src/a.ts`, with a
 * slash: a bare `index.html` is a name as often as a file) opens it, as Claude Code on the web's
 * file preview links one; any other is code.
 */
function InlineCode({ text }: { text: string }) {
  const opens = useContext(FileLinks)
  const open = text.includes('/') ? opens?.(text) : undefined
  if (open) return <FileButton label={text} path={text} open={open} />
  return <code data-inline-code dir="ltr" className={CODE_CLASS}>{text}</code>
}

/** The names with no dot that are files, not folders: `LICENSE`, `Makefile`. */
const PLAIN_FILES = /^(?:license|licence|copying|notice|authors|readme|changelog|codeowners|[a-z]*file)$/i

/**
 * Whether a link's path is a folder's: one that ends in a slash, or whose last name has no dot and
 * is none of the files named so (`LICENSE`). A line or a heading of a file (`#L12`) is no part of it.
 */
function isFolder(path: string): boolean {
  const bare = path.replace(/[#?].*$/, '')
  if (bare.endsWith('/')) return true
  const name = bare.slice(bare.lastIndexOf('/') + 1)
  return name !== '' && name !== '.' && name !== '..' && !name.includes('.') && !PLAIN_FILES.test(name)
}

/** The mark before a linked path's name, as T3 Code's: a folder's, else the file's kind's, as the panes that list files draw it. */
function PathMark({ path }: { path: string }) {
  const at = 'mr-[0.3em] inline-flex size-[1.1em] align-[-0.2em]'
  return isFolder(path) ? <Folder aria-hidden data-folder className={cn(at, 'opacity-70')} /> : <FileIcon path={path.replace(/[#?].*$/, '')} className={at} />
}

/** The place in a file a link's path ends in, as agent providers write one: `:12`, `:12:5`, `:12-20`. */
const PLACE = /:\d+(?:[:-]\d+)?$/

/** A link to a file or a folder (`[a.md](docs/a.md)`), its mark before its name: opens it where files open, else its name as code, its path on hover. */
function FileLink({ label, path }: { label: string; path: string }) {
  const file = path.replace(PLACE, '')
  const open = useContext(FileLinks)?.(file)
  if (open) return <FileButton label={label} path={file} open={open} marked />
  return (
    <code title={path} dir="ltr" className={CODE_CLASS}>
      <PathMark path={file} />
      {label}
    </code>
  )
}

/** How ChatGPT's models hand a file over: a link to its path on the computer they work on (`[Download](sandbox:/home/me/ant.png)`). */
const HANDED_OVER = /^sandbox:/

/**
 * A file the agent hands over. A picture this computer kept is the picture, as one the agent names is,
 * over the link's words, which download it. Any other is a link to its path.
 */
function HandedOver({ label, address }: { label: string; address: string }) {
  const kept = useContext(Shown).images?.[address]
  const path = address.replace(HANDED_OVER, '')
  if (kept === undefined) return <FileLink label={unticked(label)} path={path} />
  const name = fileName(path)
  return (
    <span className="inline-flex max-w-full flex-col items-start gap-1.5 align-top">
      <KeptPicture src={kept} alt="" name={name} path={path} />
      <a href={kept} download={name} className={LINK_CLASS}>
        {inline(label, true)}
      </a>
    </span>
  )
}

/** A link to a file: one the agent hands over, or its path. */
function fileLink(label: string, address: string, key: number): ReactNode {
  return HANDED_OVER.test(address) ? <HandedOver key={key} label={label} address={address} /> : <FileLink key={key} label={unticked(label)} path={address} />
}

function FileButton({ label, path, open, marked = false }: { label: string; path: string; open: () => void; marked?: boolean }) {
  return (
    <button type="button" title={`Open ${path}`} onClick={open} className={cn(LINK_CLASS, 'text-left')}>
      {marked && <PathMark path={path} />}
      {label}
    </button>
  )
}

/** The heading of `page` a link to `#to` names, as GitHub names them: by the words it shows, the second of the same words `deploy-1`. */
function headingAt(page: Element | null, to: string): HTMLElement | undefined {
  const seen = new Map<string, number>()
  let name = to
  try {
    name = decodeURIComponent(to)
  } catch {
    // Written with a bare `%`: the name as it is.
  }
  return [...(page?.querySelectorAll<HTMLElement>('[data-heading]') ?? [])].find(heading => {
    const words = slug(heading.textContent)
    const before = seen.get(words) ?? 0
    seen.set(words, before + 1)
    return (before === 0 ? words : `${words}-${before}`) === name.toLowerCase()
  })
}

/** A link to a heading of the same text (`[Deploy](#deploy)`): scrolls to it. */
function HeadingLink({ label, to }: { label: string; to: string }) {
  return (
    <a
      href={`#${to}`}
      onClick={event => {
        event.preventDefault()
        const heading = headingAt(event.currentTarget.closest('[data-markdown]'), to)
        // At once for a person whose system asks for less motion: the browser glides through a `smooth` scroll all the same.
        const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
        heading?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
      }}
      className={LINK_CLASS}
    >
      {inline(label, true)}
    </a>
  )
}

/** An attribute of an HTML tag as the text wrote it: `alt="OpenAgent"`. */
function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1] ?? new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i').exec(tag)?.[1]
}

/** An image's place in the text: a chip with an image's mark and the image's own words, its mark said by `icon`. */
function Chip({ alt, icon: Icon = ImageIcon }: { alt: string; icon?: typeof ImageIcon }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 align-middle text-[0.9em] text-foreground">
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {alt || 'Image'}
    </span>
  )
}

/** An image the text names, as it wrote it: `![alt](src)`, the same as a link's whole label (`href`), or `<img src alt width height>`. */
interface PictureProps {
  /** The text that names it, as written. */
  token: string
  alt: string
  src: string
  href?: string | undefined
  width?: string | undefined
  height?: string | undefined
}

/**
 * An image in the text. In what a person typed, the words they typed. One this computer kept (an
 * agent's chart in its copy) is the image itself; one of OpenAgent's own marks is the mark, from
 * the module's own file; one on the web is a chip, as Claude Code on the web shows one, not loaded,
 * which would tell whatever server it names that the page was read, until a click loads it in
 * place. Any other is a chip that opens its file where files open.
 */
function Picture({ token, ...image }: PictureProps) {
  const { images, typed } = useContext(Shown)
  if (typed) return <>{token}</>
  if (image.src === '') return <Chip alt={image.alt} />
  const kept = images?.[image.src]
  const path = image.src.replace(HANDED_OVER, '')
  if (kept !== undefined) return <KeptPicture src={kept} alt={image.alt} name={fileName(path) || image.alt} path={path} />
  const mark = ownMark(image.src)
  if (mark !== undefined) return <OwnMark mark={mark} {...image} />
  if (/^https?:\/\//i.test(image.src)) return <WebPicture {...image} />
  return <ImageChip alt={image.alt} href={image.href ?? path} />
}

/** The name of the file an image's address names: its last part, without a query or a heading. */
function fileName(src: string): string {
  const path = src.replace(/[?#].*$/, '')
  try {
    return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1))
  } catch {
    return path.slice(path.lastIndexOf('/') + 1)
  }
}

/**
 * An image this computer kept, at a size that reads beside the text: as large as it is up to the
 * text's width and 320px high, on white, so a drawing with no ground of its own reads in either
 * theme. A click shows it large, its name under it, with a button that opens its file (`path`)
 * where files open. One the computer no longer has is its chip.
 */
function KeptPicture({ src, alt, name, path }: { src: string; alt: string; name: string; path: string }) {
  const images = useContext(ImageFiles)
  const files = useContext(FileLinks)
  const openFile = (images ?? files)?.(path)
  const [open, setOpen] = useState(false)
  const [broken, setBroken] = useState(false)
  if (broken) return <Chip alt={alt || name} icon={ImageOff} />
  return (
    <>
      <button type="button" title={`Open ${name}`} onClick={() => setOpen(true)} className="inline-block max-w-full cursor-zoom-in align-top">
        <img data-kept-image src={src} alt={alt || name} onError={() => setBroken(true)} className="max-h-80 max-w-full rounded-lg bg-white object-contain ring-1 ring-hairline" />
      </button>
      <ImageViewer src={open ? src : undefined} name={name} onOpenFile={openFile} onClose={() => setOpen(false)} />
    </>
  )
}

/** Where OpenAgent serves its own pictures, on its repository's branch (`@main`) or any other ref: the agent providers' marks. */
const OWN_MARK = /^https:\/\/cdn\.jsdelivr\.net\/gh\/openagt\/openagent@[^/]+\/packages\/github\/assets\/(claude|codex|opencode)(?:-light|-dark)?\.svg$/

/** Each agent provider's mark on a light page and on a dark one: Claude Code's is the same on both. */
const OWN_MARKS = {
  claude: { light: claudeMark, dark: claudeMark },
  codex: { light: codexLightMark, dark: codexDarkMark },
  opencode: { light: opencodeLightMark, dark: opencodeDarkMark },
}

/** The mark of OpenAgent's an address names. */
function ownMark(src: string): keyof typeof OWN_MARKS | undefined {
  return OWN_MARK.exec(src)?.[1] as keyof typeof OWN_MARKS | undefined
}

/** One of OpenAgent's marks, at the size the text asked for, else a letter's, on the line as a letter is. */
function OwnMark({ mark, alt, width, height }: Omit<PictureProps, 'token'> & { mark: keyof typeof OWN_MARKS }) {
  const size = { width: width ?? '16', height: height ?? width ?? '16' }
  const at = 'inline-block align-[-0.2em]'
  const { light, dark } = OWN_MARKS[mark]
  if (light === dark) return <img data-own-mark={mark} src={light} alt={alt} {...size} className={at} />
  return (
    <>
      <img data-own-mark={mark} src={light} alt={alt} {...size} className={cn(at, 'dark:hidden')} />
      <img data-own-mark={mark} src={dark} alt={alt} {...size} className={cn(at, 'hidden dark:inline-block')} />
    </>
  )
}

/**
 * An image on the web: its chip until a click loads it in place, at its own size up to the text's
 * width. One that was a link's label is that link once loaded; one that could not be loaded says so.
 */
function WebPicture({ alt, src, href, width, height }: Omit<PictureProps, 'token'>) {
  const [loaded, setLoaded] = useState(false)
  const [broken, setBroken] = useState(false)
  if (broken) return <span title={`Could not load ${src}`}><Chip alt={alt} icon={ImageOff} /></span>
  if (!loaded) {
    return (
      <button type="button" title={`Load the image from ${hostOf(src)}`} onClick={() => setLoaded(true)} className="hover:opacity-80">
        <Chip alt={alt} />
      </button>
    )
  }
  const image = <img data-web-image src={src} alt={alt} referrerPolicy="no-referrer" onError={() => setBroken(true)} {...(width !== undefined ? { width } : {})} {...(height !== undefined ? { height } : {})} className="inline-block max-h-80 max-w-full align-middle" />
  return href !== undefined && /^https?:\/\//i.test(href) ? (
    <a href={href} target="_blank" rel="noreferrer">
      {image}
    </a>
  ) : (
    image
  )
}

/** The server an address on the web names. */
function hostOf(src: string): string {
  try {
    return new URL(src).host
  } catch {
    return src
  }
}

/** An image of a file this computer did not keep: its chip, which opens the file where files open, or a page it is a link to. */
function ImageChip({ alt, href }: { alt: string; href: string }) {
  const opens = useContext(FileLinks)
  if (/^https?:\/\//.test(href))
    return (
      <a href={href} target="_blank" rel="noreferrer" className="hover:opacity-80">
        <Chip alt={alt} />
      </a>
    )
  const open = opens?.(href)
  return open ? (
    <button type="button" title={`Open ${href}`} onClick={open} className="hover:opacity-80">
      <Chip alt={alt} />
    </button>
  ) : (
    <Chip alt={alt} />
  )
}

/** A tag that only wraps an image (`<picture>`, its `<source>`): nothing, but in what a person typed, the tag as written. */
function Wrapper({ token }: { token: string }) {
  return useContext(Shown).typed ? <>{token}</> : null
}

function link(href: string, label: string, key: number): ReactNode {
  return (
    <a key={key} href={href} target="_blank" rel="noreferrer" className={LINK_CLASS}>
      {inline(label, true)}
    </a>
  )
}

/** A link's words without the marks of code around a name in them: what is drawn as a file's name is code already. */
const unticked = (label: string): string => label.replace(/(?<!`)(`+)(?!`)([^]+?)(?<!`)\1(?!`)/g, '$2')

/** A link in HTML (`<a href="…">words</a>`), its words read as any; around an image, the image, which leads there. One with no address is its words. */
function htmlLink(token: string, key: number): ReactNode {
  const href = attribute(token.slice(0, token.indexOf('>') + 1), 'href')
  const label = token.replace(/^<a\s[^>]*>|<\/a>$/gi, '').trim()
  const image = /<img\b[^>]*>/i.exec(label)?.[0]
  if (image !== undefined) return <Picture key={key} token={token} alt={attribute(image, 'alt') ?? ''} src={attribute(image, 'src') ?? ''} href={href} width={attribute(image, 'width')} height={attribute(image, 'height')} />
  if (href === undefined || label === '') return <Fragment key={key}>{inline(label, true)}</Fragment>
  if (/^(?:https?:\/\/|mailto:)/.test(href)) return link(href, label, key)
  if (href.startsWith('#')) return <HeadingLink key={key} label={label} to={href.slice(1)} />
  return fileLink(label, href, key)
}

/** An address between `<` and `>`, which only say where it ends; in a text that is as it was written, they are its own. */
function Address({ address }: { address: string }) {
  const shown = <a href={address} target="_blank" rel="noreferrer" className={LINK_CLASS}>{address}</a>
  return useContext(Shown).asWritten ? <>&lt;{shown}&gt;</> : shown
}

/** What each entity seen so far stands for. */
const ENTITIES = new Map<string, string>()

/** A sign written as HTML names it (`&copy;`, `&#39;`), as the sign; one that names none is itself. */
function decoded(entity: string): string {
  let sign = ENTITIES.get(entity)
  // The browser's own list of them, read in a document apart from the page.
  if (sign === undefined) ENTITIES.set(entity, (sign = new DOMParser().parseFromString(entity, 'text/html').documentElement.textContent ?? entity))
  return sign
}

function Entity({ token }: { token: string }) {
  return useContext(Shown).asWritten ? token : decoded(token)
}

/** The tags that set a word, each with how it is drawn. */
const WORD_TAGS: Record<string, (words: ReactNode) => ReactNode> = {
  b: words => <strong>{words}</strong>,
  strong: words => <strong>{words}</strong>,
  i: words => <em>{words}</em>,
  em: words => <em>{words}</em>,
  del: words => <del>{words}</del>,
  s: words => <del>{words}</del>,
  sub: words => <sub>{words}</sub>,
  sup: words => <sup>{words}</sup>,
  code: words => <code data-inline-code dir="ltr" className={CODE_CLASS}>{words}</code>,
  kbd: words => <kbd className="rounded-sm border border-border px-1 font-mono text-[0.85em]">{words}</kbd>,
}

/** Words between two tags (`<kbd>Ctrl</kbd>`): in a page, as the tag sets them; elsewhere the tags are the text's own. */
function Tagged({ token }: { token: string }) {
  const { page } = useContext(Shown)
  const [, open, tag, words, close] = /^(<(\w+)[^>]*>)([^]*)(<\/\w+>)$/.exec(token)! as unknown as [string, string, string, string, string]
  if (page) return WORD_TAGS[tag]!(inline(words))
  return <>{open}{inline(words)}{close}</>
}

/** A line's break (`<br>`); in what a person typed, as they wrote it. */
function Break({ token }: { token: string }) {
  return useContext(Shown).typed ? token : <br />
}

/** A tag that only places what is in it (`<p align="center">`, `<span>`), in the middle of a page's text: nothing. Elsewhere it is the text's own. */
function Placing({ token }: { token: string }) {
  return useContext(Shown).page ? null : <>{token}</>
}

/** A sign with a backslash before it (`\\*`): the sign, no mark of the text's; both, where the backslash is the text's own. */
function Escaped({ token }: { token: string }) {
  return useContext(Shown).asWritten ? token : token.slice(1)
}

/** What a span of code holds: a space inside each of its ends only keeps a backtick off the marks. */
function codeIn(token: string): string {
  const text = /^(`+)([^]+)\1$/.exec(token)![2]!
  return /^ [^]*[^ ][^]* $/.test(text) ? text.slice(1, -1) : text
}

/** A link's address without the angle brackets around one with a space in it (`<my notes.md>`). */
const unbracketed = (address: string): string => address.replace(/^<(.*)>$/, '$1')

/** The marks inside a line, each its own way of {@link inline}'s to be drawn, the first that fits taken. */
const SPANS = [
  /\\[!-/:-@[-`{-~]/,
  // Between as many backticks as opened it, so code may hold fewer or more: ``a ` b``.
  /(?<!`)(?<ticks>`+)(?!`)[^]+?(?<!`)\k<ticks>(?!`)/,
  // An address with a space in it stands between angle brackets: ![chart](<my chart.png>), [notes](<my notes.md>).
  /\[!\[[^\]]*\]\((?:<[^<>\n]+>|[^\s)]+)(?: +"[^"]*")?\)\]\((?:<[^<>\n]+>|[^\s)]+)(?: +"[^"]*")?\)/,
  /!\[[^\]]*\]\((?:<[^<>\n]+>|[^\s)]+)(?: +"[^"]*")?\)/,
  /<img\b[^>]*>|<\/?picture\b[^>]*>|<source\b[^>]*>|<a\s[^>]*>(?:(?!<\/?a\b)[^])*<\/a>|<br\s*\/?>/,
  /<https?:\/\/[^\s<>]+>/,
  /<(?<tag>b|strong|i|em|del|s|sub|sup|code|kbd)(?:\s[^<>]*)?>(?:(?!<\k<tag>\b)[^])*?<\/\k<tag>>/,
  /<\/?(?:p|div|center|span|font|small|a)(?:\s[^<>]*)?\/?>/,
  /&(?:[a-zA-Z][a-zA-Z\d]{1,31}|#\d{1,7}|#[xX][\da-fA-F]{1,6});/,
  // To an address, the parentheses it opens its own; or to a file, handed over (`sandbox:`) or named, with the place in it or without.
  // Its words may hold brackets of their own, in code or out of it: [`a[0]`](…), [read(path[, options])](…). A title after the address goes unsaid.
  // A backtick is read one way only, code's or its own: read both ways, twenty names in code took seconds.
  /\[(?:`[^`]+`|\[[^[\]]*\]|`(?![^`]+`)|[^[\]`])*\]\((?:<[^<>\n]+>|mailto:[^\s()]+|(?:https?:\/\/|sandbox:)(?:[^\s()]|\([^\s()]*\))+|(?:[^\s():]|\([^\s():]*\))+|(?=[^\s:]*[./])(?:[^\s():]|\([^\s():]*\))+:\d+(?:[:-]\d+)?)(?: +"[^"]*")?\)/,
  /~~(?!\s)[^~]+(?<!\s)~~/,
  // A star inside is the text's, or opens or closes italics: **both *this* and `a_*`**. Those in code are the code's: **`src/**`**.
  // Stars that are a whole folder of a path are the path's: src/**/*.ts.
  /(?!(?<=\/)\*\*\/)\*\*(?!\s)(?:`[^`]+`|`(?![^`]+`)|[^*`]|\*(?!\*)|\*(?=\*\*(?!\*)))+?(?<!\s)\*\*(?!\*)/,
  /(?<!\*)\*(?!\s)[^*]+(?<!\s)\*(?!\*)/,
  /(?<!\w)_(?![\s_])[^_]+(?<!\s)_(?!\w)/,
  // A server's own address may be in brackets: http://[::1]:3000.
  /https?:\/\/(?:\[[\da-fA-F:.]+\][^\s<>\]]*|[^\s<>\]]+)/,
  /(?<![\w/&#])#\d+\b/,
]
  .map(span => span.source)
  .join('|')

/** A line's marks drawn. `inLink`: it is a link's words, where an address or a number leads nowhere of its own. */
function inline(text: string, inLink = false): ReactNode {
  const parts: ReactNode[] = []
  const re = new RegExp(SPANS, 'g')
  let last = 0
  let m: RegExpExecArray | null
  let key = 0
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(<Fragment key={key++}>{text.slice(last, m.index)}</Fragment>)
    const token = m[0]
    if (token.startsWith('\\')) parts.push(<Escaped key={key++} token={token} />)
    else if (token.startsWith('&')) parts.push(<Entity key={key++} token={token} />)
    else if (token.startsWith('`')) parts.push(inLink ? <code key={key++} data-inline-code dir="ltr" className={CODE_CLASS}>{codeIn(token)}</code> : <InlineCode key={key++} text={codeIn(token)} />)
    else if (token.startsWith('[![') || token.startsWith('![')) {
      // An image, alone or as a link's whole label: `![npm](…badge.svg)`, `[![npm](…)](…/package)`.
      const image = /!\[([^\]]*)\]\((<[^<>\n]+>|[^\s)]+)(?: +"[^"]*")?\)(?:\]\((<[^<>\n]+>|[^\s)]+)[^)]*\))?/.exec(token)!
      parts.push(<Picture key={key++} token={token} alt={image[1]!} src={unbracketed(image[2]!)} href={image[3] && unbracketed(image[3])} />)
    } else if (/^<img\b/i.test(token)) parts.push(<Picture key={key++} token={token} alt={attribute(token, 'alt') ?? ''} src={attribute(token, 'src') ?? ''} width={attribute(token, 'width')} height={attribute(token, 'height')} />)
    else if (/^<\/?(?:picture|source)\b/i.test(token)) parts.push(<Wrapper key={key++} token={token} />)
    else if (/^<a\s[^]*<\/a>$/i.test(token)) parts.push(htmlLink(token, key++))
    else if (/^<br/i.test(token)) parts.push(<Break key={key++} token={token} />)
    else if (/^<https?:/.test(token)) parts.push(<Address key={key++} address={token.slice(1, -1)} />)
    else if (/^<\/?(?:p|div|center|span|font|small|a)\b/i.test(token)) parts.push(<Placing key={key++} token={token} />)
    else if (token.startsWith('<')) parts.push(<Tagged key={key++} token={token} />)
    else if (token.startsWith('[')) {
      const [, label, address] = /^\[((?:`[^`]+`|\[[^[\]]*\]|`(?![^`]+`)|[^[\]`])*)\]\((<[^<>\n]+>|\S+?)(?: +"[^"]*")?\)$/.exec(token)! as unknown as [string, string, string]
      const to = unbracketed(address)
      // One with no words leads somewhere a person could not press: a page's anchor.
      if (label.trim() === '') parts.push(<Fragment key={key++} />)
      else if (inLink) parts.push(<Fragment key={key++}>{inline(label, true)}</Fragment>)
      else if (/^(?:https?:\/\/|mailto:)/.test(to)) parts.push(link(to, label, key++))
      else if (to.startsWith('#')) parts.push(<HeadingLink key={key++} label={label} to={to.slice(1)} />)
      else parts.push(fileLink(label, to, key++))
    } else if (token.startsWith('~~')) parts.push(<del key={key++}>{inline(token.slice(2, -2), inLink)}</del>)
    else if (token.startsWith('**')) parts.push(<strong key={key++}>{inline(token.slice(2, -2), inLink)}</strong>)
    else if (token.startsWith('*') || token.startsWith('_')) parts.push(<em key={key++}>{inline(token.slice(1, -1), inLink)}</em>)
    // In a link's words, its own address or an issue's number is words.
    else if (inLink) parts.push(<Fragment key={key++}>{token}</Fragment>)
    else if (token.startsWith('#')) parts.push(<IssueRef key={key++} number={token.slice(1)} />)
    else {
      // A bare address, as GitHub links it: the punctuation that ends the sentence, and a `)` it did not open, are the words after it.
      const address = addressIn(token)
      parts.push(link(address, address, key++))
      re.lastIndex = m.index + address.length
      last = re.lastIndex
      continue
    }
    last = m.index + token.length
  }
  if (last < text.length) parts.push(<Fragment key={key++}>{text.slice(last)}</Fragment>)
  return parts
}
