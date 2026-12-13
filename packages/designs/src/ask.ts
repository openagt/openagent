import { withBridge } from './bridge.js'
import { isDesignFolder, pageOf, type Board, type Design } from './design.js'
import { marksSvg, type Comment } from './thread.js'

// What an ask sends the agent: a picture of the board as the person saw it, the element they
// picked ringed and what they drew over it, and the words, saying where the comment is and how the
// agent answers in its thread. And the same read back from what was sent (`sentAsk`), for the
// session's Log, which shows it as one short row with the person's words and the answer; and
// whether the agent did answer in the thread (`answeredIn`), so the Log does not say the answer twice.

/** The tallest a picture of a page board is drawn, in its pixels. */
const MAX_PICTURE_H = 4_000

/** The board's page, as the picture of an ask draws it: in the comment's state, the element ringed, the marks over it. */
export function askPage(html: string, comment: Pick<Comment, 'state' | 'element' | 'marks'>): string {
  const ring = comment.element
    ? `<rect x="${comment.element.rect.x - 3}" y="${comment.element.rect.y - 3}" width="${comment.element.rect.w + 6}" height="${comment.element.rect.h + 6}" rx="4" fill="none" stroke="#3b6cf6" stroke-width="3"/>`
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" style="overflow:visible;display:block">${ring}${marksSvg(comment.marks.map(mark => ({ ...mark, width: Math.max(3, mark.width ?? 0) })))}</svg>`
  // Over everything the page draws, at its own coordinates, once it has drawn.
  const over = `<script>addEventListener('load', function () { var d = document.createElement('div'); d.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none'; d.innerHTML = ${JSON.stringify(svg).replace(/</g, '\\u003c')}; document.body.appendChild(d); });</script>`
  return withBridge(html, comment.state, over)
}

/** The size an ask's picture is drawn at: the board's, a page board at the width it had, as tall as what was marked on it. */
export function askSize(board: Board, comment: Pick<Comment, 'width' | 'element' | 'marks' | 'at'>): { w: number; h: number } {
  if (!board.page) return { w: board.w, h: board.h }
  const ys = [comment.at[1], ...(comment.element ? [comment.element.rect.y + comment.element.rect.h] : []), ...comment.marks.flatMap(mark => (mark.kind === 'pen' ? mark.points.map(p => p[1]) : [mark.from[1], mark.to[1]]))]
  return { w: comment.width ?? board.w, h: Math.min(MAX_PICTURE_H, Math.max(board.h, Math.max(...ys) + 80)) }
}

/** Where a comment is, in words: its board, the view it was in, the element; in a design of several pages, the page its board is on, which the person has open. */
function where(design: Design, comment: Comment): string[] {
  const board = design.boards.find(each => each.file === comment.board)
  const on = board && design.pages && design.pages.length > 1 ? pageOf(design, board) : undefined
  const page = on ? [`Page: ${on.title} (${on.id})`] : []
  // Typed in the bar at the canvas's foot, nothing pointed at: about the design, not the board its picture is of.
  if (comment.whole) return [`About: the whole design, every board it means (the picture is of ${board?.title ?? comment.board}, ${comment.board})`, ...page]
  return [
    ...page,
    `Board: ${board?.title ?? comment.board} (${comment.board})${comment.state !== undefined ? `, in the view "${comment.state}" (designs.state)` : ''}`,
    ...(comment.element ? [`Element: ${comment.element.label} (${comment.element.selector})`] : ['Element: the whole board']),
  ]
}

/**
 * How the agent answers, the last lines of what it is sent: first the boards a person changed by
 * hand since it read them (`byHand`), which are no longer as it wrote them; the last line, how to
 * answer, which names the comment ({@link sentAsk} reads it there).
 */
function howToAnswer(folder: string, id: string, byHand: readonly string[]): string {
  return [
    ...(byHand.length > 0 ? [`Changed since you wrote ${byHand.length === 1 ? 'it' : 'them'}, by hand or by an undo: ${byHand.join(', ')}. Get ${byHand.length === 1 ? 'it' : 'each'} as it is now before you change it (\`designs get ${folder}\`), and keep what they changed.`] : []),
    `Change the boards it is about in place with \`designs put\` (a new board only when they ask for options or a new screen). A question, or words to pick from (titles, names), changes no board: answer it in words. Then answer in the comment's thread, in one or two plain lines, no markdown and no pixel sizes: \`designs answer ${folder} ${id} < answer.md\` (\`designs comments ${folder}\` shows the whole thread). That answer is your whole reply: end your turn right after it, writing nothing more (no summary, no "I answered your comment").`,
  ].join('\n')
}

/** What an ask sends the agent. `picture` is where its picture is kept, for an agent that is not handed it; `byHand`, the boards changed by hand since the agent read them. */
export function askText(design: Design, folder: string, comment: Comment, picture: string | undefined, byHand: readonly string[] = []): string {
  return [
    `${comment.by.name} commented on the design "${design.title}" (${folder}):`,
    '',
    ...comment.text.split('\n').map(line => `> ${line}`),
    '',
    ...where(design, comment),
    ...(picture !== undefined ? [`Picture: what they saw, the element ringed and what they drew over it, at ${picture}`] : comment.marks.length > 0 ? ['Picture: none could be drawn'] : []),
    '',
    howToAnswer(folder, comment.id, byHand),
  ].join('\n')
}

/** What a person's reply in an ask's thread sends the agent. */
export function replyText(design: Design, folder: string, comment: Comment, text: string, by: string, byHand: readonly string[] = []): string {
  return [
    `${by} replied in the thread of comment ${comment.id} on the design "${design.title}" (${folder}):`,
    '',
    ...text.split('\n').map(line => `> ${line}`),
    '',
    ...where(design, comment),
    '',
    howToAnswer(folder, comment.id, byHand),
  ].join('\n')
}

/**
 * What a call for a different try sends the agent: the ask again, what it answered, and whether
 * that answer's change is taken out of the boards.
 */
export function rethinkText(design: Design, folder: string, comment: Comment, asked: { text: string; by: string }, answer: string | undefined, by: string, restored: boolean, picture: string | undefined, byHand: readonly string[] = []): string {
  return [
    `${by} asked for another try at what ${asked.by === by ? 'they' : asked.by} commented on the design "${design.title}" (${folder}):`,
    '',
    ...asked.text.split('\n').map(line => `> ${line}`),
    '',
    ...where(design, comment),
    ...(picture !== undefined ? [`Picture: what they saw, the element ringed and what they drew over it, at ${picture}`] : []),
    '',
    ...(answer !== undefined ? ['Your last try, which they did not keep:', '', ...answer.split('\n').map(line => `> ${line}`), ''] : []),
    `${restored ? 'That try is taken out of the boards. ' : ''}Try a different way this time, not the same change again.`,
    howToAnswer(folder, comment.id, byHand),
  ].join('\n')
}

/** A message this module sent a session for a person, read back from its text: what it was, the design and the comment it is about, and the person's words. */
export interface SentAsk {
  kind: 'ask' | 'reply' | 'rethink'
  /** Who asked, as the message names them. */
  by: string
  /** The design, by its title then and its folder. */
  title: string
  folder: string
  /** The comment, by its id. */
  id: string
  /** The person's own words, without the rest of what the agent was sent. */
  words: string
}

const SENT: readonly { kind: SentAsk['kind']; first: RegExp }[] = [
  { kind: 'rethink', first: /^(?<by>.+?) asked for another try at what .+? commented on the design "(?<title>.*)" \((?<folder>[^()\s]+)\):$/ },
  { kind: 'ask', first: /^(?<by>.+?) commented on the design "(?<title>.*)" \((?<folder>[^()\s]+)\):$/ },
  { kind: 'reply', first: /^(?<by>.+?) replied in the thread of comment \S+ on the design "(?<title>.*)" \((?<folder>[^()\s]+)\):$/ },
]

/**
 * Whether one of the command lines an agent ran answered a comment in its thread: a
 * `designs answer <folder> <id>` that did not fail, however the line feeds it its words.
 */
export function answeredIn(calls: readonly { command: string; failed?: true }[], folder: string, id: string): boolean {
  const word = (said: string) => `['"]?${said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?['"]?`
  const answers = new RegExp(`(?:^|[\\n;&|(\`\\s])designs\\s+answer\\s+${word(folder)}\\s+${word(id)}(?=[\\s;&|)<]|$)`)
  return calls.some(call => call.failed !== true && answers.test(call.command))
}

/** What a message of a session is, when this module sent it ({@link askText}, {@link replyText}, {@link rethinkText}); none for any other message. */
export function sentAsk(text: string): SentAsk | undefined {
  const lines = text.split('\n')
  for (const { kind, first } of SENT) {
    const said = first.exec(lines[0] ?? '')?.groups
    if (!said || !isDesignFolder(said['folder']!)) continue
    const id = new RegExp(`designs answer ${said['folder']!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ([\\w-]+) <`).exec(lines.at(-1) ?? '')?.[1]
    if (id === undefined) return undefined
    // The person's words: the first quoted lines, after the line that names them.
    const quoted: string[] = []
    for (const line of lines.slice(2)) {
      if (!line.startsWith('>')) break
      quoted.push(line.replace(/^> ?/, ''))
    }
    return { kind, by: said['by']!, title: said['title']!, folder: said['folder']!, id, words: quoted.join('\n') }
  }
  return undefined
}
