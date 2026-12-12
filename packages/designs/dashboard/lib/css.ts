// An element's own CSS, as its `style` holds it: read into its declarations, one changed, and
// written back. What the Properties panel and the Code tab of a board edited by hand work on.

/** One declaration: `color`, `#16a34a`. */
export type Declaration = [property: string, value: string]

/** The declarations of some CSS, in order: split at each `;` that is not in a string or in brackets (a `url(data:…;…)`). */
export function declarationsOf(css: string): Declaration[] {
  const parts: string[] = []
  let part = ''
  let depth = 0
  let quote: string | null = null
  for (const char of css) {
    if (quote !== null) {
      if (char === quote) quote = null
    } else if (char === '"' || char === "'") quote = char
    else if (char === '(') depth++
    else if (char === ')') depth = Math.max(0, depth - 1)
    else if (char === ';' && depth === 0) {
      parts.push(part)
      part = ''
      continue
    }
    part += char
  }
  parts.push(part)
  return parts.flatMap((each): Declaration[] => {
    const colon = each.indexOf(':')
    const property = colon === -1 ? '' : each.slice(0, colon).trim().toLowerCase()
    const value = colon === -1 ? '' : each.slice(colon + 1).trim()
    return property !== '' && value !== '' ? [[property, value]] : []
  })
}

/** Declarations as a `style` holds them, on one line. */
export const cssOf = (declarations: readonly Declaration[]): string => declarations.map(([property, value]) => `${property}: ${value}`).join('; ')

/** Declarations as a person reads them: one a line, each ended. */
export const cssLines = (css: string): string => declarationsOf(css).map(([property, value]) => `${property}: ${value};`).join('\n')

/** Some CSS with one property set, in the place it had, else last; an empty value takes it away. */
export function withProperty(css: string, property: string, value: string): string {
  const declarations = declarationsOf(css)
  const said = value.trim()
  const at = declarations.findIndex(([name]) => name === property)
  if (said === '') return cssOf(declarations.filter(([name]) => name !== property))
  if (at === -1) return cssOf([...declarations, [property, said]])
  return cssOf(declarations.map((each, n): Declaration => (n === at ? [property, said] : each)))
}

/** A colour as a colour well takes it, `#rrggbb`, from how a page says the colour it draws (`rgb(22, 163, 74)`); none for one with see-through in it, or any other form. */
export function hexOf(colour: string): string | undefined {
  if (/^#[0-9a-f]{6}$/i.test(colour.trim())) return colour.trim().toLowerCase()
  const said = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(colour.trim())
  if (!said || (said[4] !== undefined && said[4] !== '1' && said[4] !== '100%')) return undefined
  return `#${[said[1]!, said[2]!, said[3]!].map(each => Math.min(255, Number(each)).toString(16).padStart(2, '0')).join('')}`
}

/** The text styles a design tool offers, each a size, a weight and a line height. */
export const TEXT_STYLES = [
  { name: 'Heading 1', size: 48, weight: 700, line: '1.1' },
  { name: 'Heading 2', size: 32, weight: 700, line: '1.2' },
  { name: 'Heading 3', size: 24, weight: 600, line: '1.3' },
  { name: 'Body', size: 16, weight: 400, line: '1.5' },
  { name: 'Small', size: 13, weight: 400, line: '1.4' },
] as const

export type TextStyle = (typeof TEXT_STYLES)[number]

/** The text style an element is drawn in, by its size and weight as the board draws them; none for any other. */
export function textStyleOf(looks: Readonly<Record<string, string>>): TextStyle | undefined {
  const size = Math.round(Number.parseFloat(looks['font-size'] ?? ''))
  const weight = Number(looks['font-weight'])
  return TEXT_STYLES.find(each => each.size === size && each.weight === weight)
}

/**
 * The name of the text style an element's words are in, as a design tool names it: the style its
 * size and weight are, else what its tag says it is: a heading by its level, any other words Body.
 */
export function textStyleName(tag: string, looks: Readonly<Record<string, string>>): string {
  const level = /^h([1-6])$/.exec(tag)?.[1]
  return textStyleOf(looks)?.name ?? (level !== undefined ? `Heading ${level}` : tag === 'small' ? 'Small' : 'Body')
}

/** The properties two pieces of CSS say differently: set in one and not the other, or to another value. */
export function changedBetween(a: string, b: string): string[] {
  const [was, now] = [new Map(declarationsOf(a)), new Map(declarationsOf(b))]
  return [...new Set([...was.keys(), ...now.keys()])].filter(property => was.get(property) !== now.get(property))
}

/** Some CSS with several properties set, one after the other (`withProperty`). */
export const withProperties = (css: string, set: Readonly<Record<string, string>>): string => Object.entries(set).reduce((was, [property, value]) => withProperty(was, property, value), css)

/** How a box's edge is drawn, as the bar and the panel offer it. */
export const BORDERS = [
  { value: 'none', label: 'None' },
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dashed' },
  { value: 'dotted', label: 'Dotted' },
] as const

/** Whether the board draws an edge around an element: a style, and a width to draw it in. */
export const hasBorder = (looks: Readonly<Record<string, string>>): boolean => (looks['border-top-style'] ?? 'none') !== 'none' && Number.parseFloat(looks['border-top-width'] ?? '0') > 0

/** Whether the board fills an element: a colour behind it that is not see-through all the way. */
export const hasFill = (looks: Readonly<Record<string, string>>): boolean => !/^(|transparent|rgba\(\s*0,\s*0,\s*0,\s*0\s*\))$/.test((looks['background-color'] ?? '').trim())

/** Some CSS with the element's edge drawn in a style: one pixel wide where the board draws it with no width yet. */
export const withBorder = (css: string, looks: Readonly<Record<string, string>>, style: string): string =>
  style === 'none' ? withProperty(css, 'border-style', 'none') : withProperties(css, { 'border-style': style, ...(Number.parseFloat(looks['border-top-width'] ?? '0') > 0 ? {} : { 'border-width': '1px' }) })

/** Some CSS in a text style. */
export const inTextStyle = (css: string, style: TextStyle): string => withProperties(css, { 'font-size': `${style.size}px`, 'font-weight': String(style.weight), 'line-height': style.line })
