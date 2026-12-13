import { afterEach, describe, expect, test, vi } from 'vitest'
import { fontSheets, forgetFontSheets, withFontSheets, withoutFontSheets, withSheets } from './fonts.js'

const INTER = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap'
const SERIF = 'https://fonts.googleapis.com/css2?family=Fraunces&display=swap'
const PAGE = `<!doctype html><html><head><link rel="preconnect" href="https://fonts.googleapis.com">
<link href="${INTER.replace(/&/g, '&amp;')}" rel="stylesheet">
<link rel="stylesheet" href="https://cdn.example/site.css"><link rel="icon" href="https://fonts.googleapis.com/icon.png">
<style>@import url('${SERIF}');
body{font-family:Inter}</style></head><body><p>@import url('${SERIF}'); is how a page asks</p></body></html>`
const FACE = '@font-face{font-family:Inter;src:url(https://fonts.gstatic.com/s/inter/v1/a.woff2) format("woff2")}'

afterEach(() => {
  forgetFontSheets()
  vi.unstubAllGlobals()
})

describe("a board's web fonts", () => {
  test('the stylesheets it asks for: a link to Google Fonts for the screen, an @import of one in a style; no other link, nor words on the page', () => {
    expect(fontSheets(PAGE)).toEqual([INTER, SERIF])
    expect(fontSheets('<link rel="stylesheet" media="print" href="https://fonts.googleapis.com/css?family=Inter">')).toEqual([])
    expect(fontSheets("<link rel=stylesheet href=https://fonts.googleapis.com/css?family=Inter><LINK REL='preload stylesheet' HREF='https://fonts.googleapis.com/css?family=Lora'>")).toEqual(['https://fonts.googleapis.com/css?family=Inter', 'https://fonts.googleapis.com/css?family=Lora'])
  })

  test("the rules read stand in the link's place, and the @import's; one not read stays linked; nothing of the rules ends the style", () => {
    const drawn = withSheets(PAGE, new Map([[INTER, `${FACE}</style><script>alert(1)</script>`]]))
    expect(drawn).toContain(`<style data-designs-fonts>${FACE}<\\/style><script>alert(1)</script></style>`)
    expect(drawn).not.toContain('family=Inter')
    expect(drawn, 'not read: as it was').toContain(`<style>@import url('${SERIF}');`)
    expect(drawn).toContain('<link rel="stylesheet" href="https://cdn.example/site.css">')
    const both = withSheets(PAGE, new Map([[INTER, FACE], [SERIF, '@font-face{font-family:Fraunces}']]))
    expect(both).toContain('<style>@font-face{font-family:Fraunces}\nbody{font-family:Inter}</style>')
    expect(both, "the page's own words stay").toContain(`<p>@import url('${SERIF}'); is how a page asks</p>`)
  })

  test("a card's picture has none of them", () => {
    const small = withoutFontSheets(PAGE)
    expect(fontSheets(small)).toEqual([])
    expect(small).toContain('<style>\nbody{font-family:Inter}</style>')
    expect(small).toContain('https://cdn.example/site.css')
  })

  test('each stylesheet is read once by the page, for every board that asks for it; a page with none is itself, with nothing asked', async () => {
    const asked = vi.fn(async (_href: string, _how: RequestInit) => new Response(FACE))
    vi.stubGlobal('fetch', asked)
    const [a, b] = await Promise.all([withFontSheets(PAGE), withFontSheets(`<link rel="stylesheet" href="${INTER}"><h1>B</h1>`)])
    expect(a).toContain(`<style data-designs-fonts>${FACE}</style>`)
    expect(b).toBe(`<style data-designs-fonts>${FACE}</style><h1>B</h1>`)
    expect(asked.mock.calls.map(call => call[0]).sort()).toEqual([SERIF, INTER].sort())
    // Nothing of this page goes with the request.
    expect(asked.mock.calls[0]![1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' })
    expect(await withFontSheets('<h1>Plain</h1>')).toBe('<h1>Plain</h1>')
    expect(asked).toHaveBeenCalledTimes(2)
  })

  test('one that cannot be read leaves the board as it was written, and is not asked for again at once', async () => {
    const asked = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    vi.stubGlobal('fetch', asked)
    const linked = `<link rel="stylesheet" href="${INTER}">`
    expect(await withFontSheets(linked)).toBe(linked)
    expect(await withFontSheets(linked)).toBe(linked)
    expect(asked).toHaveBeenCalledTimes(1)
    asked.mockResolvedValueOnce(new Response('nope', { status: 503 }) as never)
    forgetFontSheets()
    expect(await withFontSheets(linked)).toBe(linked)
  })
})
