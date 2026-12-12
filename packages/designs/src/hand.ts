import { parse, parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5'
import { INLINE_TAGS } from './bridge.js'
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
//
// Words typed over are written as words alone, or, where the element holds a line of words with
// things set among them (a break, a word stressed, a link, an icon), as that line: what the page
// sends of it is read as a browser reads it and written again with nothing but a line's own
// elements in it, no script and no handler. An element that holds anything else, or a handler of
// the board's own, is not typed over: it would lose it.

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

/**
 * One edit by hand: an element's words, alone (`text`) or as a line with what is set among them
 * (`html`); its own CSS (its `style`); its place among the children of its parent; or a link's
 * address (its `href`).
 */
export type HandEdit = { kind: 'words'; text: string } | { kind: 'words'; html: string } | { kind: 'style'; css: string } | { kind: 'move'; to: number } | { kind: 'link'; href: string }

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
  if (raw['kind'] === 'words' && typeof raw['html'] === 'string' && raw['html'].length <= MAX_EDIT) return { kind: 'words', html: raw['html'] }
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
    const MORE = 'This element holds more than words: double-click deeper, to the words themselves.'
    // Words alone are changed where an element holds words alone: one with elements in it would lose them.
    if ('text' in edit && elements(element).some(each => each.tagName !== 'br')) throw new DesignError(MORE)
    // A line of words, where it holds nothing but a line's own: anything else in it, or a handler of the board's, would be lost.
    if ('html' in edit && !isLine(element)) throw new DesignError(MORE)
    const inner = 'html' in edit ? lineOf(edit.html) : edit.text.split('\n').map(escapeText).join('<br>')
    return html.slice(0, at.startTag!.endOffset) + inner + html.slice(at.endTag ? at.endTag.startOffset : at.endOffset)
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

const INLINE: readonly string[] = INLINE_TAGS
const SVG = 'http://www.w3.org/2000/svg'
/** What is never written into a line of words, its content with it: what runs, or draws another page. */
const NEVER = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'foreignobject', 'set', 'animate', 'animatetransform', 'animatemotion'])
/** Whether an attribute runs something: a handler, or an address that is a script. */
const runs = (attr: { name: string; value: string }): boolean => /^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value.replace(/[\u0000-\u0020]/g, ''))
/** Whether an element is an icon's own shape: inside an `svg`, not the `svg` itself. */
const inIcon = (element: Element): boolean => element.namespaceURI === SVG && element.tagName !== 'svg'

/** Whether an element of the file holds a line of words and no more: every element in it one a line holds, or an icon's own shape, none with a handler. */
function isLine(element: Element): boolean {
  return elements(element).every(each => !each.attrs.some(attr => /^on/i.test(attr.name)) && (inIcon(each) || INLINE.includes(each.tagName)) && isLine(each))
}

/**
 * A line of words as a page sent it, safe to write into a board's file: read as a browser reads
 * it, then written again with a line's own elements alone. Any other element is taken out, its
 * words staying; what runs is taken out whole, and so is every handler and every address that is a script.
 */
export function lineOf(html: string): string {
  const clean = (parent: { childNodes: Node[] }): void => {
    parent.childNodes = parent.childNodes.flatMap((node): Node[] => {
      if (!isElement(node)) return node.nodeName === '#text' ? [node] : []
      if (NEVER.has(node.tagName.toLowerCase())) return []
      clean(node)
      if (!inIcon(node) && !INLINE.includes(node.tagName)) return node.childNodes
      node.attrs = node.attrs.filter(attr => !runs(attr) && attr.name !== 'contenteditable')
      return [node]
    })
  }
  const line = parseFragment(html)
  clean(line)
  return serialize(line)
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
