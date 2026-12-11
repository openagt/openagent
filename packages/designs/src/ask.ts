import { withBridge } from './bridge.js'
import type { Board, Design } from './design.js'
import { marksSvg, type Comment } from './thread.js'

// What an ask sends the agent: a picture of the board as the person saw it, the element they
// picked ringed and what they drew over it, and the words, saying where the comment is and how the
// agent answers in its thread.

/** The tallest a picture of a page board is drawn, in its pixels. */
const MAX_PICTURE_H = 4_000

/** The board's page, as the picture of an ask draws it: in the comment's state, the element ringed, the marks over it. */
export function askPage(html: string, comment: Pick<Comment, 'state' | 'element' | 'marks'>): string {
  const ring = comment.element
    ? `<rect x="${comment.element.rect.x - 3}" y="${comment.element.rect.y - 3}" width="${comment.element.rect.w + 6}" height="${comment.element.rect.h + 6}" rx="4" fill="none" stroke="#3b6cf6" stroke-width="3"/>`
    : ''
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" style="overflow:visible;display:block">${ring}${marksSvg(comment.marks)}</svg>`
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

/** Where a comment is, in words: its board, the view it was in, the element. */
function where(design: Design, comment: Comment): string[] {
  const board = design.boards.find(each => each.file === comment.board)
  return [
    `Board: ${board?.title ?? comment.board} (${comment.board})${comment.state !== undefined ? `, in the view "${comment.state}" (designs.state)` : ''}`,
    ...(comment.element ? [`Element: ${comment.element.label} (${comment.element.selector})`] : ['Element: the whole board']),
  ]
}

/** How the agent answers, the last lines of what it is sent. */
function howToAnswer(folder: string, id: string): string {
  return `Change the boards it is about with \`designs put\`, then answer in the comment's thread, saying what you changed: \`designs answer ${folder} ${id} < answer.md\`. \`designs comments ${folder}\` shows the whole thread.`
}

/** What an ask sends the agent. `picture` is where its picture is kept, for an agent that is not handed it. */
export function askText(design: Design, folder: string, comment: Comment, picture: string | undefined): string {
  return [
    `${comment.by.name} commented on the design "${design.title}" (${folder}):`,
    '',
    ...comment.text.split('\n').map(line => `> ${line}`),
    '',
    ...where(design, comment),
    ...(picture !== undefined ? [`Picture: what they saw, the element ringed and what they drew over it, at ${picture}`] : comment.marks.length > 0 ? ['Picture: none could be drawn'] : []),
    '',
    howToAnswer(folder, comment.id),
  ].join('\n')
}

/** What a person's reply in an ask's thread sends the agent. */
export function replyText(design: Design, folder: string, comment: Comment, text: string, by: string): string {
  return [
    `${by} replied in the thread of comment ${comment.id} on the design "${design.title}" (${folder}):`,
    '',
    ...text.split('\n').map(line => `> ${line}`),
    '',
    ...where(design, comment),
    '',
    howToAnswer(folder, comment.id),
  ].join('\n')
}
