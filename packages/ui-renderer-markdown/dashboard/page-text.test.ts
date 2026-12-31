import { describe, expect, test } from 'vitest'
import { pageText } from './page-text.js'

describe('a page’s comments', () => {
  test('are left out, over one line or several; one in code is the code’s', () => {
    expect(pageText('a <!-- one --> b\n<!-- toc -->\nc\n<!--\nhidden\n-->\nd')).toBe('a  b\nc\nd')
    expect(pageText('Write `<!-- toc -->` where it goes')).toBe('Write `<!-- toc -->` where it goes')
    expect(pageText('```html\n<!-- kept -->\n```')).toBe('```html\n<!-- kept -->\n```')
  })

  test('one never closed goes on to the end, as in HTML', () => {
    expect(pageText('a\n<!-- b\nc')).toBe('a')
  })
})

describe('the lines a page opens with that say what it is', () => {
  test('are a block of YAML; a rule, and one further down, are the page’s', () => {
    expect(pageText('---\nname: deploy\ndescription: Deploy the shop.\n---\n\n# Deploy')).toBe('~~~~yaml\nname: deploy\ndescription: Deploy the shop.\n~~~~\n\n# Deploy')
    for (const text of ['---\nNot this\n---\n', '# A\n---\nname: b\n---\n', '---\nname: never closed\n']) expect(pageText(text), text).toBe(text)
  })
})

describe('a link whose address is given elsewhere in the page', () => {
  const site = '\n\n[site]: https://a.b/c "The site"'
  test.each([
    ['[the docs][site]', '[the docs](https://a.b/c)'],
    ['[Site][] and [site]', '[Site](https://a.b/c) and [site](https://a.b/c)'],
    ['the [`run()`][site]: it runs', 'the [`run()`](https://a.b/c): it runs'],
    ['![Logo][site] ![site]', '![Logo](https://a.b/c) ![site](https://a.b/c)'],
    ['[![Build][site]][site]', '[![Build](https://a.b/c)](https://a.b/c)'],
  ])('%s has it', (written, drawn) => {
    expect(pageText(written + site)).toBe(`${drawn}\n`)
  })

  test('its name is read whatever its case and spaces, and the first address of a name counts', () => {
    expect(pageText('[x][The  Site]\n[the site]: <https://a.b>\n[The Site]: https://c.d')).toBe('[x](https://a.b)')
  })

  test('what names no address, a link written whole, a task, a footnote and code are left as written', () => {
    for (const text of ['[x][nowhere]', '[site](https://x.y)', '- [ ] to do', 'a[0] and [^1]', '`[site]`', '\\[site]']) expect(pageText(text + site), text).toBe(`${text}\n`)
    expect(pageText('```\n[site]\n[a]: b\n```' + site)).toBe('```\n[site]\n[a]: b\n```\n')
    expect(pageText('[^1]: a note')).toBe('[^1]: a note')
  })
})
