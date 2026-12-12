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
