import { afterEach, describe, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { FileLinks, ImageFiles, IssueLinks } from '@openagt/ui/module'
import { fakeHost, mountedOf, renderWithHost } from '@openagt/ui/module/testing'
import { Markdown } from './Markdown.js'

afterEach(cleanup)

describe('a bare web address in the text', () => {
  test("is linked as GitHub links it: the full stop that ends the sentence, and a parenthesis it did not open, stay out of the link", () => {
    const said = 'Pushed to the same pull request: https://github.com/openagt/openagent/pull/2484. See also (https://en.wikipedia.org/wiki/Set_(mathematics)).'
    const { container } = render(<Markdown text={said} />)
    const links = screen.getAllByRole('link')
    expect(links.map(a => a.getAttribute('href'))).toEqual(['https://github.com/openagt/openagent/pull/2484', 'https://en.wikipedia.org/wiki/Set_(mathematics)'])
    expect(links.map(a => a.textContent)).toEqual(['https://github.com/openagt/openagent/pull/2484', 'https://en.wikipedia.org/wiki/Set_(mathematics)'])
    expect(container.textContent).toBe(said)
  })
})

// #869 + #948: the dependency-free renderer grew pipe tables and links without giving up
// the no-injected-HTML property.
describe('Markdown tables (#869)', () => {
  test('a pipe table renders as a real table', () => {
    render(<Markdown text={'| col a | col b |\n| --- | --- |\n| one | two |'} />)
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'col a' })).toBeTruthy()
    expect(screen.getByRole('cell', { name: 'two' })).toBeTruthy()
  })

  test('pipes without a separator row stay prose, not a mangled table', () => {
    render(<Markdown text={'| just | pipes |\n| in prose |'} />)
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('| just | pipes |')).toBeTruthy()
  })

  test('a column is set as its separator says: at the start, in the middle or at the end', () => {
    for (const look of ['chat', 'compact', 'document'] as const) {
      render(<Markdown text={'| a | b | c |\n| --- | :-: | --: |\n| 1 | 2 | 3 |'} look={look} />)
      expect(screen.getAllByRole('columnheader').map(th => /text-(start|center|end)/.exec(th.className)?.[1])).toEqual(['start', 'center', 'end'])
      expect(screen.getAllByRole('cell').map(td => /text-(start|center|end)/.exec(td.className)?.[1])).toEqual(['start', 'center', 'end'])
      cleanup()
    }
  })

  test("a pipe with a backslash before it is a cell's own, in code too", () => {
    render(<Markdown text={'| test | for |\n| --- | --- |\n| z-test \\| t-test | `a \\| b` |'} />)
    expect(screen.getAllByRole('cell').map(td => td.textContent)).toEqual(['z-test | t-test', 'a | b'])
  })

  test('a row still being written is a row of the table already, before its last pipe', () => {
    const { container } = render(<Markdown text={'| a | b |\n| --- | --- |\n| one | tw'} />)
    expect(screen.getAllByRole('cell').map(td => td.textContent)).toEqual(['one', 'tw'])
    expect(container.textContent).not.toContain('|')
  })

  test('a short row leaves its missing cells empty instead of collapsing the column', () => {
    render(<Markdown text={'| a | b |\n| --- | --- |\n| only |'} />)
    expect(screen.getAllByRole('cell')).toHaveLength(2)
  })

  test('a message being written says so on its box, where each block of it fades in; a whole one does not', () => {
    const { container, rerender } = render(<Markdown text={'one\n\ntwo'} fade />)
    expect(container.querySelector('[data-markdown]')?.hasAttribute('data-streaming')).toBe(true)
    rerender(<Markdown text={'one\n\ntwo'} />)
    expect(container.querySelector('[data-markdown]')?.hasAttribute('data-streaming')).toBe(false)
  })

  /** What the table's copy menu wrote to the clipboard: each item's parts, by type, read as text (a PNG as its blob's type). */
  async function copiedAs(choice: string): Promise<Record<string, string>[]> {
    const written: Record<string, string>[] = []
    class Item {
      constructor(readonly parts: Record<string, Blob | Promise<Blob>>) {}
    }
    Object.assign(globalThis, { ClipboardItem: Item })
    const read = async (type: string, part: Blob | Promise<Blob>) => [type, type.startsWith('image/') ? (await part).type : await (await part).text()]
    Object.assign(navigator, {
      clipboard: {
        write: async (items: Item[]) => {
          for (const item of items) written.push(Object.fromEntries(await Promise.all(Object.entries(item.parts).map(([type, part]) => read(type, part)))))
        },
      },
    })
    render(<Markdown text={'| name | says |\n| --- | --- |\n| `a.ts` | **one**, <two> |\n| b "c" | three<br>four |'} />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy the table' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: choice }))
    await waitFor(() => expect(written).toHaveLength(1))
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
    return written
  }

  test("an answer's table has a press under it that opens a menu of the ways to copy it", async () => {
    render(<Markdown text={'| col a | col b |\n| --- | --- |\n| one | two |'} />)
    fireEvent.click(screen.getByRole('button', { name: 'Copy the table' }))
    expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Copy as CSV', 'Copy as HTML', 'Copy as PNG'])
  })

  test('Copy as CSV takes the words the table shows, a cell with a comma, a quote or a line break quoted', async () => {
    expect(await copiedAs('Copy as CSV')).toEqual([{ 'text/plain': 'name,says\na.ts,"one, <two>"\n"b ""c""","three\nfour"' }])
  })

  test('Copy as HTML takes a plain table of its words, as a table to a rich text and as its markup to a plain one', async () => {
    const html = '<table><thead><tr><th>name</th><th>says</th></tr></thead><tbody><tr><td>a.ts</td><td>one, &lt;two&gt;</td></tr><tr><td>b "c"</td><td>three<br>four</td></tr></tbody></table>'
    expect(await copiedAs('Copy as HTML')).toEqual([{ 'text/html': html, 'text/plain': html }])
  })

  test('Copy as PNG takes a picture of the table, its words drawn where they stand', async () => {
    const drawn: string[] = []
    const calls = { fillText: (text: string) => void drawn.push(text), measureText: () => ({ fontBoundingBoxDescent: 3 }) }
    // Any other call of the canvas's draws nothing, and its settings are taken.
    const context = new Proxy(calls, { get: (target, name) => (name in target ? target[name as keyof typeof target] : () => undefined), set: () => true })
    const stubs: [object, string, unknown][] = [
      [HTMLCanvasElement.prototype, 'getContext', () => context],
      [HTMLCanvasElement.prototype, 'toBlob', (done: (blob: Blob) => void) => done(new Blob([''], { type: 'image/png' }))],
      [Range.prototype, 'getClientRects', () => [new DOMRect(0, 0, 10, 16)]],
      [Range.prototype, 'getBoundingClientRect', () => new DOMRect(0, 0, 10, 16)],
    ]
    const was = stubs.map(([on, name]) => Object.getOwnPropertyDescriptor(on, name))
    for (const [on, name, value] of stubs) Object.defineProperty(on, name, { value, configurable: true, writable: true })
    try {
      expect(await copiedAs('Copy as PNG')).toEqual([{ 'image/png': 'image/png' }])
      expect(drawn).toEqual(['name', 'says', 'a.ts', 'one', ',', '<two>', 'b', '"c"', 'three', 'four'])
    } finally {
      stubs.forEach(([on, name], i) => (was[i] ? Object.defineProperty(on, name, was[i]) : Reflect.deleteProperty(on, name)))
    }
  })
})

describe('Markdown links (#948)', () => {
  test('[text](url) renders an anchor', () => {
    render(<Markdown text={'See [the PR](https://github.com/x/y/pull/1) for detail'} />)
    const a = screen.getByRole('link', { name: 'the PR' })
    expect(a.getAttribute('href')).toBe('https://github.com/x/y/pull/1')
    expect(a.getAttribute('rel')).toContain('noreferrer')
  })

  test('a bare URL autolinks', () => {
    render(<Markdown text={'Deployed at https://example.com/app now'} />)
    expect(screen.getByRole('link', { name: 'https://example.com/app' })).toBeTruthy()
  })

  test('a link to a file path is the file\'s name as code, with the path on hover, and no link', () => {
    render(<Markdown text={'Added [PROJECT.md](/Users/me/repo/PROJECT.md) and [the test](src/a.test.ts).'} />)
    expect(screen.queryByRole('link')).toBeNull()
    const name = screen.getByText('PROJECT.md')
    expect(name.tagName).toBe('CODE')
    expect(name.getAttribute('title')).toBe('/Users/me/repo/PROJECT.md')
    expect(screen.getByText('the test').getAttribute('title')).toBe('src/a.test.ts')
    expect(document.body.textContent).toContain('Added PROJECT.md and the test.')
  })

  test("a link to a file has the mark of the file's kind before its name, and a link to a folder a folder's", () => {
    render(<Markdown text={'See [a.ts](src/a.ts#L12), [LICENSE](LICENSE), [Makefile](Makefile), [the UI](packages/ui) and [docs](docs/).'} />)
    const mark = (name: string) => {
      const code = screen.getByText(name)
      expect(code.tagName).toBe('CODE')
      expect(code.firstElementChild!.getAttribute('aria-hidden')).toBe('true')
      return code.querySelector('[data-folder]') ? 'folder' : code.firstElementChild!.querySelector('svg') ? 'file' : 'none'
    }
    expect(['a.ts', 'LICENSE', 'Makefile', 'the UI', 'docs'].map(mark)).toEqual(['file', 'file', 'file', 'folder', 'folder'])
    expect(document.body.textContent).toContain('See a.ts, LICENSE, Makefile, the UI and docs.')
  })

  test('a server\'s own address in brackets is a link, whole; the scheme alone is none', () => {
    render(<Markdown text={'It runs at http://[::1]:3000/a. An address opens with https:// here'} />)
    expect(screen.getAllByRole('link').map(a => a.getAttribute('href'))).toEqual(['http://[::1]:3000/a'])
  })

  test('a file in a folder whose name has parentheses is a file, with a place in it or without', () => {
    const { container } = render(<Markdown text={'See [the page](src/app/(auth)/page.tsx) and [line 12](src/app/(auth)/page.tsx:12).'} />)
    expect([...container.querySelectorAll('code')].map(code => code.title)).toEqual(['src/app/(auth)/page.tsx', 'src/app/(auth)/page.tsx:12'])
    expect(container.textContent).toBe('See the page and line 12.')
  })

  test('an address with a port, or with parentheses or a colon of its own, is a link', () => {
    const to = ['http://localhost:3000/settings', 'https://en.wikipedia.org/wiki/Set_(mathematics)', 'https://github.com/settings/apps/new?name=a:b']
    render(<Markdown text={to.map((href, i) => `[page ${i}](${href})`).join(' and ')} />)
    expect(screen.getAllByRole('link').map(a => [a.textContent, a.getAttribute('href')])).toEqual(to.map((href, i) => [`page ${i}`, href]))
    expect(document.body.textContent).toBe('page 0 and page 1 and page 2')
  })

  test('a link to a place in a file is the file, which it opens, the place on hover', () => {
    const opened: string[] = []
    render(<Markdown text={'See [index.ts](/repo/server/index.ts:12) and [app.ts](src/app.ts:4-9).'} />)
    expect(screen.getByText('index.ts').getAttribute('title')).toBe('/repo/server/index.ts:12')
    expect(document.body.textContent).toBe('See index.ts and app.ts.')
    cleanup()
    render(
      <FileLinks.Provider value={path => () => opened.push(path)}>
        <Markdown text={'See [app.ts](src/app.ts:4-9).'} />
      </FileLinks.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'app.ts' }))
    expect(opened).toEqual(['src/app.ts'])
  })

  test('an address between angle brackets, as one with a space in it is written, is the address without them', () => {
    const opened: string[] = []
    const { container } = render(
      <FileLinks.Provider value={path => () => opened.push(path)}>
        <Markdown
          text={'See [the notes](<docs/my notes.md>), [line 12](<my app.ts:12> "There"), [the site](<https://a.test/x (1)>) and ![the chart](<my chart.png>).'}
          images={{ 'my chart.png': '/_images/ccc.png' }}
        />
      </FileLinks.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'the notes' }))
    fireEvent.click(screen.getByRole('button', { name: 'line 12' }))
    expect(opened).toEqual(['docs/my notes.md', 'my app.ts'])
    expect(screen.getByRole('link', { name: 'the site' }).getAttribute('href')).toBe('https://a.test/x (1)')
    const picture = container.querySelector('img[data-kept-image]')!
    expect([picture.getAttribute('src'), picture.getAttribute('alt')]).toEqual(['/_images/ccc.png', 'the chart'])
    expect(container.textContent).toBe('See the notes, line 12, the site and .')
    cleanup()
    render(<Markdown text={'[click](<javascript:alert(1)>)'} />)
    expect(screen.queryByRole('link')).toBeNull()
  })

  test('a javascript: target stays plain text', () => {
    render(<Markdown text={'[click](javascript:alert(1))'} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(document.body.textContent).toContain('[click](javascript:alert(1))')
  })

  test('a URL inside backticks stays literal code', () => {
    render(<Markdown text={'run `curl https://example.com` locally'} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('curl https://example.com')).toBeTruthy()
  })
})

describe('Markdown inline', () => {
  test("one line's marks only: what is in backticks is code and an address a link, and no block is made", () => {
    const { container } = render(
      <p>
        <Markdown text={'Run `pnpm install` first, see https://example.com/setup.'} look="inline" />
      </p>,
    )
    expect(container.querySelector('p > code')?.textContent).toBe('pnpm install')
    expect(screen.getByRole('link', { name: 'https://example.com/setup' }).getAttribute('href')).toBe('https://example.com/setup')
    expect(container.textContent).toBe('Run pnpm install first, see https://example.com/setup.')
    expect(container.querySelector('[data-markdown]')).toBeNull()
  })
})

// The `compact` look shrinks the renderer a notch so a reply reads at the density of the event log.
describe('Markdown compact', () => {
  test('the body renders at text-xs', () => {
    const { container } = render(<Markdown text="hello" look="compact" />)
    expect(container.querySelector('.text-xs')).toBeTruthy()
  })

  test('a heading is smaller than its full-size counterpart', () => {
    const { unmount } = render(<Markdown text={'# Section'} look="compact" />)
    expect(screen.getByText('Section').className).toContain('text-sm')
    unmount()
    render(<Markdown text={'# Section'} />)
    expect(screen.getByText('Section').className).toContain('chat-h1')
  })

  test("in a reply, headings are set as T3 Code sets them: a step each for the first three, then the text's size (theme.css), semibold, with room above every one but the first", () => {
    render(<Markdown text={'# Title\n\n## Part\n\n### Piece\n\n#### Detail'} />)
    const sizes = { Title: 'chat-h1', Part: 'chat-h2', Piece: 'chat-h3', Detail: 'chat-h4' }
    for (const [words, size] of Object.entries(sizes)) {
      const look = screen.getByText(words).className.split(' ')
      for (const one of [size, 'font-semibold', 'mb-2', '[&:not(:first-child)]:mt-5']) expect(look).toContain(one)
    }
    // The text, larger: no heading of the page's outline.
    expect(screen.queryByRole('heading')).toBeNull()
  })

  test('in a reply a nested bullet list is circles, and a done task is struck through', () => {
    const { container } = render(<Markdown text={'- one\n  - inner\n\n- [x] done\n- [ ] todo'} />)
    expect(container.querySelector('ul ul')!.className).toContain('list-[circle]')
    expect(screen.getByText('done').className).toContain('line-through')
    expect(screen.getByText('todo').className ?? '').not.toContain('line-through')
  })
})

// What an agent's answer is made of beyond paragraphs: each of these used to print its own
// Markdown signs (`1.`, `>`, the backticks inside bold) as text.
describe('Markdown lists', () => {
  test('numbered lines are one numbered list, also with blank lines between them', () => {
    render(<Markdown text={'Steps:\n\n1. read\n\n2. write\n\n3. check\n\nDone.'} />)
    const lists = screen.getAllByRole('list')
    expect(lists).toHaveLength(1)
    expect(lists[0]!.tagName).toBe('OL')
    expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['read', 'write', 'check'])
    expect(screen.getByText('Done.').tagName).toBe('P')
  })

  test('a list in a message is set as T3 Code sets one: 20px in, 4px between two items, and no room of its own under it; in a page it keeps its own', () => {
    render(<Markdown text={'Kept:\n\n- a\n- b\n\nAfter.'} />)
    const list = screen.getByRole('list').className.split(' ')
    for (const look of ['ps-5', 'space-y-1']) expect(list).toContain(look)
    for (const look of ['ms-7', '[&:not(:last-child)]:mb-[21px]']) expect(list).not.toContain(look)
    cleanup()
    render(<Markdown text={'Kept:\n\n- a\n- b\n\nAfter.'} look="page" />)
    for (const look of ['ms-7', '[&>li]:ps-[7px]', 'space-y-[3px]', '[&:not(:last-child)]:mb-[21px]']) expect(screen.getByRole('list').className.split(' ')).toContain(look)
  })

  test('a number left out of a list stays out: "do 4" means the one that was read', () => {
    render(<Markdown text={'1. one\n3. three\n4. four\n4. again\n9. nine'} />)
    expect(screen.getAllByRole('listitem').map(li => li.getAttribute('value'))).toEqual([null, '3', null, null, '9'])
    cleanup()
    // Written all alike, they count up, as Markdown has it.
    render(<Markdown text={'1. one\n1. two\n1. three'} />)
    expect(screen.getAllByRole('listitem').map(li => li.getAttribute('value'))).toEqual([null, null, null])
  })

  test('a numbered list keeps the number it starts at', () => {
    render(<Markdown text={'3. third\n4. fourth'} />)
    expect(screen.getByRole('list').getAttribute('start')).toBe('3')
  })

  test('a list under an item is drawn inside that item', () => {
    render(<Markdown text={'- skills:\n  - tickets\n  - queue\n- hooks'} />)
    const [outer, inner] = screen.getAllByRole('list')
    expect(outer!.children).toHaveLength(2)
    expect(inner!.parentElement).toBe(outer!.children[0])
    expect(Array.from(inner!.children).map(li => li.textContent)).toEqual(['tickets', 'queue'])
  })

  test('numbers under a bullet are a numbered list inside it', () => {
    render(<Markdown text={'- first\n  1. one\n  2. two'} />)
    const [outer, inner] = screen.getAllByRole('list')
    expect(outer!.tagName).toBe('UL')
    expect(inner!.tagName).toBe('OL')
  })

  test('bullets after numbers are a list of their own', () => {
    render(<Markdown text={'1. one\n2. two\n- a bullet'} />)
    expect(screen.getAllByRole('list').map(list => list.tagName)).toEqual(['OL', 'UL'])
  })

  test('a code block under an item stays in the item', () => {
    render(<Markdown text={'1. run it:\n   ```\n   npm test\n   ```\n2. read the output'} />)
    expect(screen.getAllByRole('list')).toHaveLength(1)
    expect(screen.getByText('npm test').closest('li')).toBe(screen.getAllByRole('listitem')[0])
  })

  test('a code block opened on the item\'s own line is the item\'s, and what is under it goes on', () => {
    for (const look of ['chat', 'document'] as const) {
      const { container } = render(<Markdown text={'- ```js\n  if (a) {\n    b()\n  }\n  ```\n  then this\n- two\n  - ```\n    deep\n    ```\n\nafter'} look={look} />)
      expect([...container.querySelectorAll('pre')].map(pre => pre.textContent), look).toEqual(['if (a) {\n  b()\n}', 'deep'])
      expect(screen.getAllByRole('listitem')).toHaveLength(3)
      expect(screen.getByText('then this').closest('li'), look).toBe(container.querySelector('li'))
      expect(screen.getByText('after').closest('li')).toBeNull()
      cleanup()
    }
  })

  test('a code block under an item is the item\'s up to its closing fence, however it is indented', () => {
    // The code at the left edge, with a line that looks like an item, and the closing fence there too.
    render(<Markdown text={'1. Changed the title:\n   ```diff\n-<title>Hello</title>\n- one more\n```\n2. Next step\n\nAll done.\n\n```\nlater\n```'} />)
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]!.querySelector('pre')!.textContent).toBe('-<title>Hello</title>\n- one more')
    expect(items[1]!.textContent).toBe('Next step')
    expect(screen.getByText('All done.').tagName).toBe('P')
    expect(screen.getByText('later').closest('pre')).toBeTruthy()
  })

  test('code under an item keeps its shape, whatever its indent against the fence', () => {
    render(<Markdown text={'1. Changed:\n   ```js\nfunction f() {\n  if (x) {\n\treturn 1\n  }\n}\n   ```\n2. next'} />)
    expect(document.querySelector('pre')!.textContent).toBe('function f() {\n  if (x) {\n\treturn 1\n  }\n}')
    cleanup()
    // Indented with its fence: the indent they share is cut, a diff's unchanged lines keep their own space.
    render(<Markdown text={'- the diff:\n  ```diff\n   same\n  -old\n  +new\n  ```'} />)
    expect(document.querySelector('pre')!.textContent).toBe(' same\n-old\n+new')
  })

  test('a code block in a message is as wide as the message, under a strip that names its language and holds its copy button, which takes the code and says so to a screen reader', async () => {
    const written: string[] = []
    Object.assign(navigator, { clipboard: { writeText: (text: string) => { written.push(text); return Promise.resolve() } } })
    render(<Markdown text={'```ts\nnpm test\n```'} />)
    const block = document.querySelector('[data-language="ts"]')!
    expect(block.className.split(' ')).toContain('w-full')
    expect(block.className).not.toContain('w-fit')
    // The strip is over the lines: the language at its start, the presses at its end.
    const strip = block.firstElementChild!
    expect(strip.nextElementSibling!.tagName).toBe('PRE')
    expect(strip.firstElementChild!.textContent).toBe('ts')
    // Text selected across the block takes its lines, not the language's name.
    expect(strip.className.split(' ')).toContain('select-none')
    expect(Array.from(strip.querySelectorAll('button')).map(button => button.getAttribute('aria-label'))).toEqual(['Wrap the lines', 'Copy the code'])
    fireEvent.click(screen.getByRole('button', { name: 'Copy the code' }))
    await waitFor(() => expect(written).toEqual(['npm test']))
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
  })

  test("a shell's code block shows a terminal in its strip, in place of the language's name, which a screen reader still hears", () => {
    for (const language of ['bash', 'sh', 'zsh', 'shell']) {
      render(<Markdown text={`\`\`\`${language}\nnpm test\n\`\`\``} />)
      const mark = document.querySelector(`[data-language="${language}"]`)!.firstElementChild!.firstElementChild!
      expect(mark.tagName.toLowerCase()).toBe('svg')
      expect(mark.getAttribute('aria-label')).toBe(language)
      expect(mark.closest('div')!.textContent).toBe('')
      cleanup()
    }
  })

  test('a code block fenced as no language says "text"', () => {
    render(<Markdown text={'```\nplain lines\n```'} />)
    expect(document.querySelector('[data-language="text"]')!.firstElementChild!.firstElementChild!.textContent).toBe('text')
  })

  test("a code block's lines are wrapped to the box at first; its press keeps them whole, the box scrolling, and wraps them again", () => {
    render(<Markdown text={'```bash\nnpm test\n```'} />)
    const press = screen.getByRole('button', { name: 'Wrap the lines' })
    const lines = () => document.querySelector('pre')!.className.split(' ')
    expect(press.getAttribute('aria-pressed')).toBe('true')
    expect(lines()).toContain('whitespace-pre-wrap')
    fireEvent.click(press)
    expect(press.getAttribute('aria-pressed')).toBe('false')
    expect(lines()).toContain('whitespace-pre')
    expect(lines()).not.toContain('whitespace-pre-wrap')
    expect(lines()).toContain('overflow-x-auto')
    fireEvent.click(press)
    expect(press.getAttribute('aria-pressed')).toBe('true')
    expect(lines()).toContain('whitespace-pre-wrap')
  })

  test('in a dashboard page a document keeps the page\'s font, its headings under the page\'s title, its code wrapped; a file keeps its own look', () => {
    render(<Markdown text={'## Plan\n\n```css\nfooter { position: fixed; }\n```'} look="page" />)
    expect(document.querySelector('[data-markdown]')!.className).not.toContain('font-serif')
    expect(screen.getByRole('heading', { name: 'Plan' }).className).toContain('text-base')
    expect(screen.getByText('css')).toBeTruthy()
    expect(document.querySelector('pre')!.className).toContain('whitespace-pre-wrap')
    cleanup()
    render(<Markdown text={'## Plan\n\n```css\nfooter { position: fixed; }\n```'} look="document" />)
    expect(document.querySelector('[data-markdown]')!.className).toContain('font-serif')
    expect(document.querySelector('pre')!.className).not.toContain('whitespace-pre-wrap')
  })

  test('a closing fence written at the left edge leaves the code as it is under a well-closed one', () => {
    render(<Markdown text={'1. run:\n   ```bash\n   npm test\n   npm run build\n```\n2. next'} />)
    expect(document.querySelector('pre')!.textContent).toBe('npm test\nnpm run build')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  test('a code block after a list inside a list is the outer item\'s, not the last inner item\'s', () => {
    render(<Markdown text={'- a\n  - b\n  ```\ncode\n  ```\n- d'} />)
    const [outer, inner] = screen.getAllByRole('list')
    expect(inner!.querySelector('pre')).toBeNull()
    // The block is the outer item's own child: its card, with the code in it.
    expect(outer!.children[0]!.querySelector(':scope > div > pre')!.textContent).toBe('code')
  })

  test('items written at uneven indents are still one list', () => {
    render(<Markdown text={'  - a\n- b'} />)
    expect(screen.getAllByRole('list')).toHaveLength(1)
  })

  test('a sentence that opens with a year is no list', () => {
    render(<Markdown text={'2024. That was the year.'} />)
    expect(screen.queryByRole('list')).toBeNull()
  })

  test('a task list keeps its checkboxes', () => {
    render(<Markdown text={'- [x] done\n- [ ] left'} />)
    expect(screen.getAllByRole('checkbox').map(box => box.getAttribute('aria-checked'))).toEqual(['true', 'false'])
  })

  test('the text after a list is not part of it', () => {
    render(<Markdown text={'- one\n- two\nAfter.'} />)
    expect(screen.getByText('After.').closest('li')).toBeNull()
  })
})

describe('Markdown fenced blocks a module draws (ui.render)', () => {
  const Diagram = ({ content }: { content: string }) => <figure aria-label="diagram">{content}</figure>
  const modules = mountedOf({
    renders: [
      { kind: 'mermaid', Render: Diagram, package: 'mermaid', projects: ['p1'] },
      { kind: 'await-choices', package: 'ask', projects: ['p1'] },
    ],
  })
  const withModules = (text: string) => renderWithHost(<Markdown text={text} />, fakeHost('@openagt/ui-renderer-markdown'), modules)

  test("a block of a language a module draws is the module's, given the block's lines, closed or still being written", () => {
    withModules('Before.\n\n```mermaid\ngraph TD\n  a --> b\n```\n\nAfter.')
    expect(screen.getByRole('figure', { name: 'diagram' }).textContent).toBe('graph TD\n  a --> b')
    expect(document.querySelector('pre')).toBeNull()
    cleanup()
    withModules('```mermaid\ngraph')
    expect(screen.getByRole('figure', { name: 'diagram' }).textContent).toBe('graph')
  })

  test('a block a module shows elsewhere, where it is written, is code: it is seen as it is', () => {
    withModules('```await-choices\n{ "title": "Which?" }\n```')
    expect(document.querySelector('pre')!.textContent).toBe('{ "title": "Which?" }')
  })
})

describe('Markdown quotes and rules', () => {
  test('lines that start with > are one quote, without the sign', () => {
    render(<Markdown text={'It now reads:\n\n> A static page.\n> **No build step.**\n\nSay if you want other words.'} />)
    const quote = document.querySelector('blockquote')!
    expect(quote.textContent).toBe('A static page.No build step.')
    expect(quote.querySelector('strong')?.textContent).toBe('No build step.')
    expect(document.body.textContent).not.toContain('>')
  })

  test('a quote that opens with [!NOTE] is a callout, named and marked as GitHub draws it; any other word is a quote', () => {
    render(<Markdown text={'> [!NOTE]\n> Run `pnpm build` first.\n\n> [!warning]\n> - it deletes\n\n> [!OTHER]\n> text'} />)
    const note = screen.getByRole('note', { name: 'Note' })
    expect(note.textContent).toBe('NoteRun pnpm build first.')
    expect(note.querySelector('svg')).toBeTruthy()
    expect(screen.getByRole('note', { name: 'Warning' }).querySelector('li')!.textContent).toBe('it deletes')
    expect([...document.querySelectorAll('blockquote')].map(quote => quote.textContent)).toEqual(['[!OTHER]text'])
  })

  test('quotes in quotes without end stay text past a depth, and a huge list is drawn', () => {
    render(<Markdown text={`${'>'.repeat(5000)} deep`} />)
    expect(document.querySelectorAll('blockquote').length).toBeLessThan(20)
    expect(document.body.textContent).toContain('deep')
    cleanup()
    render(<Markdown text={`- item\n${'  under\n'.repeat(130_000)}`} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  test('the first characters of a bullet that opens in bold are no rule', () => {
    render(<Markdown text={'* **'} />)
    expect(screen.queryByRole('separator')).toBeNull()
  })

  test('--- alone on a line is a rule', () => {
    render(<Markdown text={'above\n\n---\n\nbelow'} />)
    expect(screen.getByRole('separator')).toBeTruthy()
    expect(document.body.textContent).toBe('abovebelow')
  })
})

describe('Markdown inline code', () => {
  test('a name in bold is still code, with no backticks printed', () => {
    render(<Markdown text={'**`index.html`** is the whole site'} />)
    const name = screen.getByText('index.html')
    expect(name.tagName).toBe('CODE')
    expect(name.parentElement!.tagName).toBe('STRONG')
    expect(document.body.textContent).toBe('index.html is the whole site')
  })
})

describe('Markdown diffs', () => {
  test('a diff block colours what was added and what was removed', () => {
    render(<Markdown text={'```diff\n-<title>Hello</title>\n+<title>Hello page</title>\n same\n```'} />)
    expect(screen.getByText(/^-<title>Hello<\/title>/).className).toBe('text-danger')
    expect(screen.getByText(/^\+<title>Hello page<\/title>/).className).toBe('text-success')
    expect(document.querySelector('pre')!.textContent).toBe('-<title>Hello</title>\n+<title>Hello page</title>\n same')
  })

  test('a code block that is no diff is left as it is', () => {
    render(<Markdown text={'```\n- not a removal\n```'} />)
    expect(document.querySelector('pre span')).toBeNull()
  })
})

describe('Markdown issue and pull request numbers', () => {
  const pages = (number: number) => `https://github.com/me/shop/issues/${number}`

  test('#12 is a link to the page the chat gives that number', () => {
    render(
      <IssueLinks.Provider value={pages}>
        <Markdown text={'Both merged from PRs #4 and #3.'} />
      </IssueLinks.Provider>,
    )
    expect(screen.getByRole('link', { name: '#4' }).getAttribute('href')).toBe('https://github.com/me/shop/issues/4')
    expect(screen.getByRole('link', { name: '#3' }).getAttribute('href')).toBe('https://github.com/me/shop/issues/3')
  })

  test('without a page for the number, and where the number is no reference, #12 stays text', () => {
    render(<Markdown text={'PR #4 is open.'} />)
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.getByText('PR #4 is open.')).toBeTruthy()
    cleanup()
    render(
      <IssueLinks.Provider value={() => undefined}>
        <Markdown text={'PR #4 is open.'} />
      </IssueLinks.Provider>,
    )
    expect(screen.queryByRole('link')).toBeNull()
    cleanup()
    render(
      <IssueLinks.Provider value={pages}>
        <Markdown text={'The colour #0f172a, C#7, a#2, see https://x.dev/a#3 and `#5`.'} />
      </IssueLinks.Provider>,
    )
    expect(screen.queryAllByRole('link').map(a => a.textContent)).toEqual(['https://x.dev/a#3'])
  })
})

describe('Markdown code blocks in colour', () => {
  const colours = (container: HTMLElement) => [...container.querySelectorAll('pre code span')].filter(span => (span as HTMLElement).style.color.startsWith('var(--code-'))

  test('a block of a language the dashboard knows comes in colour once its grammar is loaded, the text unchanged', async () => {
    const { container } = render(<Markdown text={'```bash\ngit checkout -b feature/x\ngit add .\n```'} />)
    expect(container.querySelector('pre code')?.textContent).toBe('git checkout -b feature/x\ngit add .')
    await waitFor(() => expect(colours(container).length).toBeGreaterThan(1))
    expect(container.querySelector('pre code')?.textContent).toBe('git checkout -b feature/x\ngit add .')
  })

  test('a block with no language, or one not known, stays plain, and a diff keeps its own colours', () => {
    const { container } = render(<Markdown text={'```\nplain text\n```\n\n```klingon\nqapla\n```\n\n```diff\n+added\n```'} />)
    expect(colours(container)).toHaveLength(0)
    expect(container.querySelector('.text-success')?.textContent).toBe('+added')
  })
})

// A file read as a page, as the Files pane shows a Markdown file.
describe('Markdown as a page', () => {
  test('the lines of a paragraph wrapped in its source are one paragraph; in a reply, each line is its own', () => {
    const text = 'A single static page. It shows a\n**centered\nheading**, and a line ending in two spaces  \nbreaks there.\n\nNext paragraph.'
    const { container } = render(<Markdown text={text} look="document" />)
    const paragraphs = Array.from(container.querySelectorAll('p'))
    expect(paragraphs.map(p => p.textContent)).toEqual(['A single static page. It shows a centered heading, and a line ending in two spacesbreaks there.', 'Next paragraph.'])
    expect(paragraphs[0]!.querySelector('strong')!.textContent).toBe('centered heading')
    expect(paragraphs[0]!.querySelectorAll('br')).toHaveLength(1)
    cleanup()
    const reply = render(<Markdown text={'one\ntwo'} />)
    expect(Array.from(reply.container.querySelectorAll('p')).map(p => p.textContent)).toEqual(['one', 'two'])
  })

  test("a list item's wrapped line goes on with its words", () => {
    const { container } = render(<Markdown text={'- first item that\n  wraps here\n- second'} look="document" />)
    expect(Array.from(container.querySelectorAll('li')).map(li => li.textContent)).toEqual(['first item that wraps here', 'second'])
  })

  test('headings are headings, and a link to one scrolls to it', () => {
    const scrolled: string[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.textContent ?? '')
    }
    render(<Markdown text={'# Hello\n\nSee [Deploy](#deploy).\n\n## Deploy Steps\n\n## Deploy'} look="document" />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Hello')
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Deploy Steps', 'Deploy'])
    fireEvent.click(screen.getByRole('link', { name: 'Deploy' }))
    expect(scrolled).toEqual(['Deploy'])
  })

  test('a table of contents leads to each heading as GitHub names it: by the words it shows, also in another script, and the second of the same words', () => {
    const scrolled: (string | null)[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.textContent)
      if (this.nextElementSibling) scrolled.push(this.nextElementSibling.textContent)
    }
    const contents = '[a](#the-run-command) [b](#caf%C3%A9) [c](#usage-1) [d](#100%)'
    render(<Markdown text={`${contents}\n\n## The [\`run\`](https://a.b/c) *command*\n\n## Café\n\n## Usage\n\nfirst\n\n## Usage\n\nsecond`} look="document" />)
    for (const name of ['a', 'b', 'c', 'd']) fireEvent.click(screen.getByRole('link', { name }))
    expect(scrolled).toEqual(['The run command', 'Café', 'Café', 'Usage', 'Usage', 'second'])
  })

  test('a table is a card whose header row is shaded and whose first column stays on one line', () => {
    const { container } = render(<Markdown text={'| Path | Purpose |\n| --- | --- |\n| `index.html` | The page |\n| `a.svg` | An icon |'} look="document" />)
    expect(container.querySelector('table')!.parentElement!.className).toContain('rounded-lg')
    expect(container.querySelector('th')!.className).toContain('bg-muted')
    const cells = container.querySelectorAll('tbody td')
    expect(cells[0]!.className).toContain('whitespace-nowrap')
    expect(cells[1]!.className).not.toContain('border-t')
    expect(cells[2]!.className).toContain('border-t')
  })

  test('in a page a code block names its language beside its copy button and keeps its lines whole, with no press to wrap them', () => {
    const { container } = render(<Markdown text={'```sh\nopen index.html        # macOS\n```'} look="document" />)
    expect(screen.getByText('sh')).toBeTruthy()
    expect(container.querySelector('pre')!.className).toMatch(/whitespace-pre(\s|$)/)
    expect(screen.queryByRole('button', { name: 'Wrap the lines' })).toBeNull()
  })

  test('a path of a file of the project opens it; a bare name, and a path to no file, are code', () => {
    const opened: string[] = []
    const files = new Set(['.github/workflows/deploy.yml', 'index.html', 'docs/a.md'])
    render(
      <FileLinks.Provider value={path => (files.has(path) ? () => opened.push(path) : undefined)}>
        <Markdown text={'Driven by `.github/workflows/deploy.yml`, see `index.html`, `src/gone.ts` and [the notes](docs/a.md).'} look="document" />
      </FileLinks.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: '.github/workflows/deploy.yml' }))
    fireEvent.click(screen.getByRole('button', { name: 'the notes' }))
    expect(opened).toEqual(['.github/workflows/deploy.yml', 'docs/a.md'])
    expect(screen.getByText('index.html').tagName).toBe('CODE')
    expect(screen.getByText('src/gone.ts').tagName).toBe('CODE')
  })
})

// A README's own layout: HTML tags and images, as Claude Code on the web's file preview shows them.
describe('Markdown images and a README’s HTML', () => {
  const readme = [
    '<img src="./logo.svg?v=2" alt="OpenAgent" align="left" width="170" />',
    '',
    '### OpenAgent',
    '',
    '[![npm](https://img.shields.io/npm/v/x)](https://www.npmjs.com/package/x) [![License: MIT](https://img.shields.io/badge/MIT.svg)](./LICENSE) ![Logo](./logo.svg)',
    '',
    '<br clear="left" />',
    '<p align="center">',
    '<h2 align="center">Get started</h2>',
    '</p>',
    'Read <a href="https://example.test/docs">the docs</a>.',
  ].join('\n')

  test('images are chips with their words: nothing is loaded until a click loads one in place, a link once loaded when a link holds it', () => {
    const { container } = render(<Markdown text={readme} look="document" />)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('OpenAgent', { selector: 'span' })).toBeTruthy()
    expect(screen.getByText('License: MIT').closest('a')).toBeNull()
    expect(screen.getByText('Logo').closest('a')).toBeNull()
    const npm = screen.getByText('npm').closest('button')!
    expect(npm.title).toBe('Load the image from img.shields.io')
    expect(npm.closest('a')).toBeNull()
    fireEvent.click(npm)
    const loaded = container.querySelector<HTMLImageElement>('img[data-web-image]')!
    expect(loaded.getAttribute('src')).toBe('https://img.shields.io/npm/v/x')
    expect(loaded.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(loaded.closest('a')!.getAttribute('href')).toBe('https://www.npmjs.com/package/x')
    // The others stay unloaded.
    expect(container.querySelectorAll('img')).toHaveLength(1)
    fireEvent.error(loaded)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('npm').closest('[title]')!.getAttribute('title')).toBe('Could not load https://img.shields.io/npm/v/x')
  })

  test('a tag that only lays out is no text, a heading in HTML is a heading, and a link in HTML a link', () => {
    const { container } = render(<Markdown text={readme} look="document" />)
    expect(container.textContent).not.toMatch(/<br|<p|<\/p|<img|align=/)
    expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('OpenAgent')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Get started')
    expect(screen.getByRole('link', { name: 'the docs' }).getAttribute('href')).toBe('https://example.test/docs')
  })
})

// An agent's reply names the images it made (`![chart](chart.png)`) and its byline OpenAgent's marks.
describe('Markdown images this computer kept, and OpenAgent’s marks', () => {
  const kept = { 'logo.svg': '/_images/aaa.svg', '/repo/shots/chart.png': '/_images/bbb.png' }

  test('an image this computer kept is the image itself, from its copy, and a click shows it large with its name', async () => {
    const { container } = render(<Markdown text={'Here: ![the logo](logo.svg)\n\n![chart](/repo/shots/chart.png) and ![gone](gone.png)'} images={kept} />)
    const pictures = [...container.querySelectorAll<HTMLImageElement>('img[data-kept-image]')]
    expect(pictures.map(img => [img.getAttribute('src'), img.alt])).toEqual([
      ['/_images/aaa.svg', 'the logo'],
      ['/_images/bbb.png', 'chart'],
    ])
    // One it did not keep is its chip.
    expect(screen.getByText('gone', { selector: 'span' })).toBeTruthy()
    fireEvent.click(screen.getByTitle('Open chart.png'))
    const large = await screen.findByRole('dialog', { name: 'Image' })
    expect(large.querySelector('img')!.getAttribute('src')).toBe('/_images/bbb.png')
    expect(large.textContent).toContain('chart.png')
  })

  test('shown large, a kept image whose file the page opens has a button beside its name that opens it there', async () => {
    const opened: string[] = []
    render(
      <ImageFiles.Provider value={path => (path.startsWith('/') ? undefined : () => opened.push(path))}>
        <Markdown text={'![the logo](logo.svg) ![chart](/repo/shots/chart.png)'} images={kept} />
      </ImageFiles.Provider>,
    )
    fireEvent.click(screen.getByTitle('Open chart.png'))
    expect(screen.queryByRole('button', { name: /in the side panel/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByTitle('Open logo.svg'))
    fireEvent.click(await screen.findByRole('button', { name: 'Open logo.svg in the side panel' }))
    expect(opened).toEqual(['logo.svg'])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  test('a picture the agent hands over by a link, as ChatGPT writes one, is the picture, over the words, which download it', async () => {
    const opens: string[] = []
    const { container } = render(
      <ImageFiles.Provider value={path => () => opens.push(path)}>
        <Markdown text={'Meet **Rivet**!\n\n[Download the drawing (PNG)](sandbox:/home/me/mechanical-ant.png)'} images={{ 'sandbox:/home/me/mechanical-ant.png': '/_images/ccc.png' }} />
      </ImageFiles.Provider>,
    )
    const picture = container.querySelector<HTMLImageElement>('img[data-kept-image]')!
    expect([picture.getAttribute('src'), picture.alt]).toEqual(['/_images/ccc.png', 'mechanical-ant.png'])
    const words = screen.getByRole('link', { name: 'Download the drawing (PNG)' })
    expect([words.getAttribute('href'), words.getAttribute('download')]).toEqual(['/_images/ccc.png', 'mechanical-ant.png'])
    expect(container.textContent).toBe('Meet Rivet!Download the drawing (PNG)')
    fireEvent.click(screen.getByTitle('Open mechanical-ant.png'))
    fireEvent.click(await screen.findByRole('button', { name: 'Open mechanical-ant.png in the side panel' }))
    expect(opens).toEqual(['/home/me/mechanical-ant.png'])
  })

  test('any other file the agent hands over is its words as a file, its path on hover, and never the raw link', () => {
    const { container } = render(<Markdown text={'[The report](sandbox:/home/me/report.pdf), [a drawing](sandbox:/home/me/(b)/gone.png) and <a href="sandbox:/home/me/data.csv">the data</a>'} />)
    expect([...container.querySelectorAll('code')].map(code => code.title)).toEqual(['/home/me/report.pdf', '/home/me/(b)/gone.png', '/home/me/data.csv'])
    expect(container.textContent).toBe('The report, a drawing and the data')
    expect(screen.queryByRole('link')).toBeNull()
  })

  test('an image by its `sandbox:` address is the image as any other', () => {
    const { container } = render(<Markdown text={'![ant](sandbox:/home/me/ant.png) ![gone](sandbox:/home/me/gone.png)'} images={{ 'sandbox:/home/me/ant.png': '/_images/ccc.png' }} />)
    expect([...container.querySelectorAll('img')].map(img => [img.getAttribute('src'), img.alt])).toEqual([['/_images/ccc.png', 'ant']])
    expect(screen.getByText('gone', { selector: 'span' })).toBeTruthy()
  })

  test('a kept image this computer no longer has is its chip', () => {
    const { container } = render(<Markdown text="![the logo](logo.svg)" images={kept} />)
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText('the logo', { selector: 'span' })).toBeTruthy()
  })

  test("OpenAgent's marks of the agent providers are drawn from the module's own files, at the size asked, never from where the text points", () => {
    const assets = 'https://cdn.jsdelivr.net/gh/openagt/openagent@main/packages/github/assets'
    const byline = [
      `<img src="${assets}/claude.svg" width="16" height="16" align="top" alt="Claude Code"> opus-5-5`,
      `<picture><source media="(prefers-color-scheme: dark)" srcset="${assets}/codex-dark.svg"><img src="${assets}/codex-light.svg" width="16" height="16" align="top" alt="Codex"></picture> gpt-5.5`,
      `<picture><source media="(prefers-color-scheme: dark)" srcset="${assets}/opencode-dark.svg"><img src="${assets}/opencode-light.svg" width="16" height="16" align="top" alt="OpenCode"></picture> big-pickle`,
    ].join('\n')
    const { container } = render(<Markdown text={byline} />)
    const marks = [...container.querySelectorAll<HTMLImageElement>('img[data-own-mark]')]
    expect(marks.map(img => [img.dataset.ownMark, img.alt, img.getAttribute('width')])).toEqual([
      ['claude', 'Claude Code', '16'],
      ['codex', 'Codex', '16'],
      ['codex', 'Codex', '16'],
      ['opencode', 'OpenCode', '16'],
      ['opencode', 'OpenCode', '16'],
    ])
    for (const mark of marks) expect(mark.getAttribute('src')).not.toContain('jsdelivr')
    expect(container.textContent).toBe(' opus-5-5 gpt-5.5 big-pickle')
  })

  test('in what a person typed, HTML reads as they wrote it, a tag alone on its line too', () => {
    const said = ['<div>', '  <h1>Shop</h1>', 'one<br>two', '</div>']
    const { container } = render(<Markdown text={said.join('\n')} typed />)
    expect([...container.querySelectorAll('p')].map(p => p.textContent)).toEqual(said.map(line => line.trim()))
    expect(container.querySelector('br')).toBeNull()
  })

  test('in what a person typed, an image reads as they wrote it, not drawn', () => {
    const typed = '(1) ![logo](logo.svg) (2) <img src="https://example.test/a.png" alt="A"> (3) [![npm](https://img.shields.io/x.svg)](https://npmjs.com/x)'
    const { container } = render(<Markdown text={typed} images={kept} typed />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('button')).toBeNull()
    expect(container.textContent).toBe(typed)
  })
})

describe('Markdown emphasis', () => {
  test('a star with a space on its inner side is no emphasis: the stars of a pattern stay', () => {
    const { container } = render(<Markdown text="the leaked GIT_AUTHOR_* and GIT_COMMITTER_* variables" />)
    expect(container.querySelector('em')).toBeNull()
    expect(container.textContent).toBe('the leaked GIT_AUTHOR_* and GIT_COMMITTER_* variables')
  })

  test.each(['Both src/**/*.ts here.', 'src/**/*.ts and test/**/*.test.ts'])('the stars of a path stay: %s', text => {
    const { container } = render(<Markdown text={text} />)
    expect(container.querySelector('em, strong')).toBeNull()
    expect(container.textContent).toBe(text)
  })

  test('stars that hug their words still make italic and bold', () => {
    const { container } = render(<Markdown text="an *italic* word and a **bold** one" />)
    expect(container.querySelector('em')?.textContent).toBe('italic')
    expect(container.querySelector('strong')?.textContent).toBe('bold')
  })
})

describe('text written right to left', () => {
  test('each block of the text runs its own way, what is inside one with it; code always runs left to right', () => {
    const { container } = render(<Markdown text={'مرحبا بالعالم\n\n- أول\n  - داخل\n\n> [!NOTE]\n> ملاحظة\n\n> اقتباس `a/b.ts`\n\n```\nls\n```'} />)
    const dirs = [...container.querySelectorAll('p, ul, blockquote, [role="note"], code, [role="note"] span')].map(each => [each.tagName, each.getAttribute('dir')])
    expect(dirs).toEqual([
      ['P', 'auto'],
      ['UL', 'auto'],
      ['UL', null],
      ['DIV', 'auto'],
      ['P', null],
      ['SPAN', 'ltr'],
      ['P', null],
      ['BLOCKQUOTE', 'auto'],
      ['P', null],
      ['CODE', 'ltr'],
      ['CODE', null],
    ])
    expect(container.querySelector('pre')!.closest('[dir]')!.getAttribute('dir')).toBe('ltr')
  })
})

describe('the marks inside a line, as GitHub reads them', () => {
  /** The text as it is drawn, each mark by its element. */
  const drawn = (text: string, props: Partial<Parameters<typeof Markdown>[0]> = {}) => {
    const { container } = render(<Markdown text={text} {...props} />)
    const html = container.querySelector('p')!.innerHTML.replace(/ (?:class|title|dir|data-inline-code)="[^"]*"/g, '')
    cleanup()
    return html
  }

  test('code between two backticks may hold one, and a space inside each end is not its own', () => {
    expect(drawn('Not ``a`b`` but `` `r1` ``.')).toBe('Not <code>a`b</code> but <code>`r1`</code>.')
    expect(drawn('one ` alone')).toBe('one ` alone')
  })

  test('what is struck through, and italics between underscores; an underscore inside a word is the word’s', () => {
    expect(drawn('~~Babysit AI~~ and _Reported by a person._')).toBe('<del>Babysit AI</del> and <em>Reported by a person.</em>')
    expect(drawn('snake_case_name, __init__.py, ~5 and ~10')).toBe('snake_case_name, __init__.py, ~5 and ~10')
  })

  test('bold holds code with two stars in it', () => {
    const { container } = render(<Markdown text={'**all of `src/**` and `a**b`** but not this'} />)
    expect(container.querySelector('strong')?.textContent).toBe('all of src/** and a**b')
    expect(container.textContent).toBe('all of src/** and a**b but not this')
  })

  test('bold holds italics, and a star of its own', () => {
    expect(drawn('**Do it, *without* the fix:** now')).toBe('<strong>Do it, <em>without</em> the fix:</strong> now')
    expect(drawn('**all *of it***')).toBe('<strong>all <em>of it</em></strong>')
    expect(drawn('**The `GIT_AUTHOR_*` ones** and **more**')).toBe('<strong>The <code>GIT_AUTHOR_*</code> ones</strong> and <strong>more</strong>')
  })

  test('a sign with a backslash before it is the sign; in what a person typed or a tool said, both stay', () => {
    expect(drawn('renderPageClient()\\. Before, \\*it\\* was \\`x\\`, in `a\\.b` and C:\\Users')).toBe('renderPageClient(). Before, *it* was `x`, in <code>a\\.b</code> and C:\\Users')
    expect(drawn('match \\d+\\.', { typed: true })).toBe('match \\d+\\.')
    const { container } = render(<Markdown text={'match \\d+\\.'} look="inline" />)
    expect(container.textContent).toBe('match \\d+\\.')
  })
})

test('a double click on a name in code selects the whole of it', () => {
  render(<Markdown text={'On `agent/fix-login.v2` now'} />)
  fireEvent.doubleClick(screen.getByText('agent/fix-login.v2'))
  expect(getSelection()?.toString()).toBe('agent/fix-login.v2')
  getSelection()?.removeAllRanges()
  fireEvent.doubleClick(screen.getByText(/On/))
  expect(getSelection()?.toString()).toBe('')
})

describe('fenced blocks', () => {
  test('a block of four backticks, or of ~, holds one of three whole', () => {
    for (const marks of ['````', '~~~']) {
      render(<Markdown text={`${marks}md\nRun:\n\`\`\`bash\npnpm test\n\`\`\`\n${marks}\nafter`} />)
      expect([...document.querySelectorAll('pre')].map(pre => pre.textContent)).toEqual(['Run:\n```bash\npnpm test\n```'])
      expect(screen.getByText('after').tagName).toBe('P')
      cleanup()
    }
  })

  test('so does one under a list item, which goes on after it', () => {
    render(<Markdown text={'1. write:\n   ````md\n   ```bash\n     pnpm test\n   ```\n   ````\n2. next'} />)
    expect([...document.querySelectorAll('pre')].map(pre => pre.textContent)).toEqual(['```bash\n  pnpm test\n```'])
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })

  test('a line that closes its own backticks opens no block', () => {
    render(<Markdown text={'```pnpm test``` runs them\nafter'} />)
    expect(document.querySelector('pre')).toBeNull()
    expect(screen.getByText('pnpm test').tagName).toBe('CODE')
  })
})

describe('a link’s words', () => {
  const drawn = (text: string, look: 'chat' | 'document' = 'chat') => render(<Markdown text={text} look={look} />).container

  test('are read as any words: code is code, not backticks, and bold is bold', () => {
    const { container } = render(<Markdown text="See [the `Protect main` ruleset](https://a.b/rules) and [**all**](https://a.b)" />)
    const [rules, all] = [...container.querySelectorAll('a')]
    expect(rules!.textContent).toBe('the Protect main ruleset')
    expect(rules!.querySelector('code')!.textContent).toBe('Protect main')
    expect(all!.querySelector('strong')!.textContent).toBe('all')
  })

  test('hold no link of their own: an address or an issue’s number in them is words', () => {
    const { container } = render(
      <IssueLinks.Provider value={number => `https://a.b/issues/${number}`}>
        <Markdown text="[https://a.b/c](https://a.b/c) and [fixes #12](https://a.b/pull/1)" />
      </IssueLinks.Provider>,
    )
    expect([...container.querySelectorAll('a')].map(a => a.textContent)).toEqual(['https://a.b/c', 'fixes #12'])
  })

  test('that hold many names in code are read at once, also where no link comes of them', () => {
    const names = Array.from({ length: 40 }, (_, at) => `\`name${at}\``).join(', ')
    const start = performance.now()
    const { container } = render(<Markdown text={`[${names}]`} />)
    expect(performance.now() - start).toBeLessThan(2000)
    expect(container.querySelectorAll('code')).toHaveLength(40)
  })

  test('may hold brackets; a title after the address is not shown; an email address is a link', () => {
    const at = (text: string) => [...drawn(text).querySelectorAll('a')].map(a => [a.textContent, a.getAttribute('href')])
    expect(at('[read(path[, options])](https://a.b/read)')).toEqual([['read(path[, options])', 'https://a.b/read']])
    cleanup()
    expect(at('[`a[0]`](https://a.b "First")')).toEqual([['a[0]', 'https://a.b']])
    cleanup()
    expect(at('[write to us](mailto:me@a.b)')).toEqual([['write to us', 'mailto:me@a.b']])
    cleanup()
    expect(at('[no](javascript:alert(1)) and [no](data:text/html,x)')).toEqual([])
  })

  test('that are a file’s name have no backticks around it', () => {
    expect(drawn('[`a.ts`](src/a.ts)').textContent).toBe('a.ts')
  })
})

describe('what a README is written with', () => {
  const page = (text: string) => render(<Markdown text={text} look="document" />).container

  test('a word’s tag sets it: keys, raised and lowered, bold, code; a tag that only places its text is not shown', () => {
    const c = page('Press <kbd>Ctrl</kbd> + <kbd>K</kbd>, H<sub>2</sub>O, <b>now **all**</b>, <code>a &lt; b</code>, <span align="center">here</span>')
    expect([...c.querySelectorAll('kbd')].map(k => k.textContent)).toEqual(['Ctrl', 'K'])
    expect(c.querySelector('sub')!.textContent).toBe('2')
    expect(c.querySelector('strong')!.textContent).toBe('now all')
    expect(c.querySelector('code')!.textContent).toBe('a < b')
    expect(c.textContent).toBe('Press Ctrl + K, H2O, now all, a < b, here')
  })

  test('in a reply a tag is what the reply is about: it stays as written', () => {
    const { container } = render(<Markdown text="Wrap it in a <div> or a <span>, and use <kbd>**K**</kbd>; Map<string, T> is a type" />)
    expect(container.textContent).toBe('Wrap it in a <div> or a <span>, and use <kbd>K</kbd>; Map<string, T> is a type')
  })

  test('a sign written by its name is the sign, but in what a person typed', () => {
    expect(page('&copy; A &amp; B &#39;x&#39; &nope;').textContent).toBe("© A & B 'x' &nope;")
    cleanup()
    expect(render(<Markdown text={'&copy; and <https://a.b>'} typed />).container.textContent).toBe('&copy; and <https://a.b>')
  })

  test('an address between angle brackets is the address', () => {
    const c = page('See <https://a.b/c>.')
    expect(c.textContent).toBe('See https://a.b/c.')
    expect(c.querySelector('a')!.getAttribute('href')).toBe('https://a.b/c')
  })

  test('a link in HTML has its words read, and around an image it is the image', () => {
    const c = page('<a href="https://a.b"><b>Docs</b></a> <a href="https://a.b">\n<img src="https://a.b/i.png" alt="Badge">\n</a> <a name="top"></a>')
    expect(c.querySelector('a')!.querySelector('strong')!.textContent).toBe('Docs')
    expect(c.querySelector('button')!.textContent).toBe('Badge')
    expect(c.textContent!.trim()).toBe('Docs Badge')
  })

  test('a part kept folded opens on a click, and what is in it is drawn as the page is', () => {
    const c = page('<details>\n<summary>More <b>ways</b></summary>\n\n- one\n\n```html\n</details>\n```\n\n<details><summary>Inner</summary>deep</details>\n\n</details>\n\nafter')
    const [outer, inner] = [...c.querySelectorAll('details')]
    expect(outer!.open).toBe(false)
    expect(outer!.querySelector('summary')!.textContent).toBe('More ways')
    expect(outer!.querySelector('li')!.textContent).toBe('one')
    expect(outer!.querySelector('pre')!.textContent).toBe('</details>')
    expect(inner!.textContent).toBe('Innerdeep')
    expect(outer!.contains(screen.getByText('after'))).toBe(false)
  })

  test('a heading may be underlined, closed with its own marks, or be HTML over several lines', () => {
    const c = page('Title\n=====\ntext\n\nPart\n---\n\n## Closed ##\n\n## About C#\n\n<h1 align="center">\n  <img src="https://a.b/i.png" alt="Logo">\n  Name\n</h1>\n\na\n\n---\n\nb')
    expect([...c.querySelectorAll('h1, h2')].map(h => `${h.tagName} ${h.textContent!.replace(/\s+/g, ' ').trim()}`)).toEqual(['H1 Title', 'H2 Part', 'H2 Closed', 'H2 About C#', 'H1 Logo Name'])
    expect(c.querySelectorAll('hr')).toHaveLength(1)
  })
})
