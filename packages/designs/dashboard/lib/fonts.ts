// A board's web fonts. A board is drawn as a page of no origin, so the browser keeps nothing of
// what it loads for the next board, nor for the next visit: a design of four boards that link the
// same Google Fonts stylesheet asked for it four times, each board blank until its own came, and
// the Designs page, a board small on every card, a hundred times. Here the page reads each
// stylesheet once, as itself, which the browser does keep, and puts its rules in the board in the
// link's place: the board draws at once, and asks only for the font files it uses. A card's
// picture, a board drawn a few dozen pixels wide, leaves the web fonts out. Apart from React, so it
// is tested alone.

/** Where the stylesheets of web fonts read here are: Google Fonts, whose rules name their font files by whole addresses, and let any page read them. */
const FONT_SHEET = /^https:\/\/fonts\.googleapis\.com\//

/** How long the page waits for a font stylesheet before it draws the board with its link as it was. */
const SHEET_WAIT_MS = 2_000

/** How long a stylesheet that could not be read is not asked for again: a computer with no network does not wait for each board. */
const SHEET_RETRY_MS = 60_000

const LINK = /<link\b[^>]*>/gi
const STYLE = /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi
const IMPORT = /@import\s+(?:url\(\s*)?(["']?)(https:\/\/fonts\.googleapis\.com\/[^"')\s]+)\1\s*\)?[^;]*;/gi

/** An attribute of a tag, as its page wrote it. */
function attribute(tag: string, name: string): string | undefined {
  const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return found ? (found[1] ?? found[2] ?? found[3])!.replace(/&amp;/g, '&') : undefined
}

/** The font stylesheet a `<link>` asks for, by its address: one that is a stylesheet for every screen. None for any other link. */
function linkedSheet(tag: string): string | undefined {
  const rel = attribute(tag, 'rel')?.toLowerCase().split(/\s+/) ?? []
  const media = attribute(tag, 'media')?.trim().toLowerCase()
  const href = attribute(tag, 'href')
  if (!rel.includes('stylesheet') || rel.includes('alternate') || (media !== undefined && media !== '' && media !== 'all' && media !== 'screen')) return undefined
  return href !== undefined && FONT_SHEET.test(href) ? href : undefined
}

/** Each font stylesheet of a page, put through `as`: its `<link>`, given the link and the address; its `@import` in a style, given the rule and the address. */
function eachSheet(html: string, as: (said: string, href: string, kind: 'link' | 'import') => string): string {
  return html
    .replace(LINK, tag => {
      const href = linkedSheet(tag)
      return href === undefined ? tag : as(tag, href, 'link')
    })
    .replace(STYLE, (_all, open: string, css: string, close: string) => open + css.replace(IMPORT, (rule, _quote: string, href: string) => as(rule, href, 'import')) + close)
}

/** The font stylesheets a board's page asks for, by their addresses, each once. */
export function fontSheets(html: string): string[] {
  const found = new Set<string>()
  eachSheet(html, (said, href) => (found.add(href), said))
  return [...found]
}

/** Rules put in a page's own style: nothing of them ends it. */
const inStyle = (css: string): string => css.replace(/<\/(style)/gi, '<\\/$1')

/** A board's page with the rules of each font stylesheet read (`sheets`, by address) in its link's place; one not read stays as it was. */
export function withSheets(html: string, sheets: ReadonlyMap<string, string>): string {
  return eachSheet(html, (said, href, kind) => {
    const css = sheets.get(href)
    if (css === undefined) return said
    return kind === 'link' ? `<style data-designs-fonts>${inStyle(css)}</style>` : inStyle(css)
  })
}

/** A board's page with no web font: what a card's picture draws, where a board is a few dozen pixels wide and its letters are not read. */
export function withoutFontSheets(html: string): string {
  return eachSheet(html, () => '')
}

/** The stylesheets read, by their addresses: once for the page's life; one that could not be read, again after a while. */
const read = new Map<string, Promise<string | undefined>>()

/** A font stylesheet's rules, read by this page; none when it cannot be read in time. Never throws. */
export function fontSheet(href: string): Promise<string | undefined> {
  let sheet = read.get(href)
  if (!sheet) {
    // As any page asks for it: nothing of this page goes with the request.
    sheet = fetch(href, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(SHEET_WAIT_MS) })
      .then(answer => (answer.ok ? answer.text() : undefined))
      .catch(() => undefined)
    read.set(href, sheet)
    void sheet.then(css => css === undefined && setTimeout(() => read.delete(href), SHEET_RETRY_MS))
  }
  return sheet
}

/** A board's page with its font stylesheets' rules in it, each read once by this page. A page with none is itself, at once. */
export async function withFontSheets(html: string): Promise<string> {
  const hrefs = fontSheets(html)
  if (hrefs.length === 0) return html
  const sheets = new Map<string, string>()
  await Promise.all(
    hrefs.map(async href => {
      const css = await fontSheet(href)
      if (css !== undefined) sheets.set(href, css)
    }),
  )
  return withSheets(html, sheets)
}

/** Forget the stylesheets read: a test starts anew. */
export function forgetFontSheets(): void {
  read.clear()
}
