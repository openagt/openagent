import { parse, type DefaultTreeAdapterMap } from 'parse5'
import { DesignError } from './design.js'

// An edit a person made in a board by hand, written into the board's HTML file: the same file the
// agent writes, so the agent reads the change the next time it reads the board. The file is the
// agent's own writing, so only the part edited changes in it, the rest stays letter for letter: the
// file is read as a browser reads it, the element found by its path (which child it is, from the
// body down), and its place in the file's text cut and written over.
//
// The page names the element as it stands in the page drawn, which the board's own scripts may
// have changed since. So the element found in the file must be the one meant: the same tag, saying
// the same words. Else nothing is written, and the person is told to ask the agent.

type Node = DefaultTreeAdapterMap['childNode']
type Element = DefaultTreeAdapterMap['element']

/** Which element an edit is of: its path from the body, and what the page saw there. */
export interface HandTarget {
  /** Which child it is of its parent, the parent of its own, and so on from the body: `[0, 2]`. */
  path: number[]
  /** Its tag, in small letters. */
  tag: string
  /** The start of its words before the edit, spaces as one. */
  said: string
}

/** One edit by hand: an element's words, its own CSS (its `style`), its place among the children of its parent, or a link's address (its `href`). */
export type HandEdit = { kind: 'words'; text: string } | { kind: 'style'; css: string } | { kind: 'move'; to: number } | { kind: 'link'; href: string }

/** How much of an element's words tell it from another. */
export const SAID_LENGTH = 300

/** The longest words, or CSS, one edit writes. */
const MAX_EDIT = 20_000

const NOT_FOUND = 'This part of the board is not in its file as it is drawn: its own script drew it, or the file changed. Ask the agent to change it.'

const isElement = (node: Node): node is Element => 'tagName' in node
const elements = (parent: { childNodes: Node[] }): Element[] => parent.childNodes.filter(isElement)
const wordsOf = (node: Node): string => ('value' in node ? node.value : 'childNodes' in node ? node.childNodes.map(wordsOf).join('') : '')
/** Words as the page tells them: spaces as one, the start of them. */
export const saidOf = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, SAID_LENGTH)

const escapeText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** An edit a page sent, checked; none for anything else. */
export function handEditOf(value: unknown): HandEdit | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  if (raw['kind'] === 'words' && typeof raw['text'] === 'string' && raw['text'].length <= MAX_EDIT) return { kind: 'words', text: raw['text'] }
  if (raw['kind'] === 'style' && typeof raw['css'] === 'string' && raw['css'].length <= MAX_EDIT) return { kind: 'style', css: raw['css'] }
  if (raw['kind'] === 'move' && typeof raw['to'] === 'number' && Number.isInteger(raw['to']) && raw['to'] >= 0) return { kind: 'move', to: raw['to'] }
  // No script for an address: the board is the agent's page, not a way to run what a link says.
  if (raw['kind'] === 'link' && typeof raw['href'] === 'string' && raw['href'].length <= 2_000 && !/^\s*javascript:/i.test(raw['href'])) return { kind: 'link', href: raw['href'].trim() }
  return undefined
}

/** An edit's element as a page sent it, checked; none for anything else. */
export function handTargetOf(value: unknown): HandTarget | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const path = raw['path']
  if (!Array.isArray(path) || path.length === 0 || path.length > 200 || !path.every(n => typeof n === 'number' && Number.isInteger(n) && n >= 0)) return undefined
  if (typeof raw['tag'] !== 'string' || !/^[a-z][a-z0-9-]*$/.test(raw['tag']) || typeof raw['said'] !== 'string') return undefined
  return { path: path as number[], tag: raw['tag'], said: saidOf(raw['said']) }
}

/** The element of a board's file an edit is of, and its parent; throws a {@link DesignError} when the file has none such. */
function find(html: string, target: HandTarget): { element: Element; parent: { childNodes: Node[] } & Node } {
  const document = parse(html, { sourceCodeLocationInfo: true })
  const root = elements(document).find(each => each.tagName === 'html')
  let parent: Element | undefined = root && elements(root).find(each => each.tagName === 'body')
  let element: Element | undefined
  for (const index of target.path) {
    if (element) parent = element
    element = parent && elements(parent)[index]
    if (!element) throw new DesignError(NOT_FOUND)
  }
  // An element the browser made up (a table's body, say) is nowhere in the file.
  if (!element || !parent || !element.sourceCodeLocation?.startTag || element.tagName !== target.tag || saidOf(wordsOf(element)) !== target.said) throw new DesignError(NOT_FOUND)
  return { element, parent }
}

/**
 * A board's HTML with one edit by hand written into it, the rest of it as it was. Throws a
 * {@link DesignError}, in words for the person, when the element is not found in it as the page
 * saw it, or the edit is not one this element takes.
 */
export function handEdit(html: string, target: HandTarget, edit: HandEdit): string {
  const { element, parent } = find(html, target)
  const at = element.sourceCodeLocation!
  if (edit.kind === 'words') {
    // Words are changed where an element holds words alone: one with elements in it would lose them.
    if (elements(element).some(each => each.tagName !== 'br')) throw new DesignError('This element holds more than words: double-click deeper, to the words themselves.')
    const text = edit.text.split('\n').map(escapeText).join('<br>')
    return html.slice(0, at.startTag!.endOffset) + text + html.slice(at.endTag ? at.endTag.startOffset : at.endOffset)
  }
  if (edit.kind === 'style') return withAttribute(html, element, 'style', edit.css.replace(/\s+/g, ' ').trim())
  if (edit.kind === 'link') {
    if (element.tagName !== 'a') throw new DesignError('Only a link takes an address: pick the link itself.')
    return withAttribute(html, element, 'href', edit.href)
  }
  // Its place among its parent's elements: their texts change places, what stands between them stays where it is.
  const siblings = elements(parent)
  if (siblings.some(each => !each.sourceCodeLocation)) throw new DesignError(NOT_FOUND)
  const from = siblings.indexOf(element)
  const to = Math.min(edit.to, siblings.length - 1)
  if (to === from) return html
  const order = siblings.filter(each => each !== element)
  order.splice(to, 0, element)
  let out = ''
  let end = 0
  siblings.forEach((slot, n) => {
    const here = slot.sourceCodeLocation!
    const put = order[n]!.sourceCodeLocation!
    out += html.slice(end, here.startOffset) + html.slice(put.startOffset, put.endOffset)
    end = here.endOffset
  })
  return out + html.slice(end)
}

/** A board's HTML with one attribute of an element set, in the place it had, else after the tag's name; an empty value takes it away. */
function withAttribute(html: string, element: Element, name: string, value: string): string {
  const at = element.sourceCodeLocation!
  const was = at.attrs?.[name]
  if (was) return html.slice(0, value === '' ? trimBefore(html, was.startOffset) : was.startOffset) + (value === '' ? '' : `${name}="${escapeAttr(value)}"`) + html.slice(was.endOffset)
  if (value === '') return html
  // After the tag's name, before its other attributes.
  const after = at.startTag!.startOffset + 1 + element.tagName.length
  return `${html.slice(0, after)} ${name}="${escapeAttr(value)}"${html.slice(after)}`
}

/** Where the spaces before `offset` start: an attribute taken out takes the space before it. */
function trimBefore(html: string, offset: number): number {
  let at = offset
  while (at > 0 && /\s/.test(html[at - 1]!)) at--
  return at
}
