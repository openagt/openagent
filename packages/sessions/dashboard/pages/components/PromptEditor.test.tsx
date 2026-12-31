import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createRef } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import type { ProjectSummary } from '../../../../ui/src/index.js'
import { projectLabels } from '@openagt/plugins/browser'
import { ProjectLabelsContext } from '../../../../ui/dashboard/lib/project-labels.js'
import { PromptEditor, type PromptDraft, type PromptEditorHandle } from './PromptEditor.js'

// The real Tiptap editor (no mock): what's under test is the keyboard seam itself — which
// Enter reaches the submit callback and which stays an editing key (#1510).

afterEach(cleanup)

async function renderEditor() {
  const onSubmit = vi.fn()
  const onChange = vi.fn()
  render(<PromptEditor onChange={onChange} onSubmit={onSubmit} projects={[]} />)
  // immediatelyRender: false — the contenteditable appears a tick after mount.
  const box = await waitFor(() => {
    const el = document.querySelector('[role="textbox"]')
    if (!el) throw new Error('editor not mounted yet')
    return el as HTMLElement
  })
  return { box, onSubmit }
}

test('with autoFocus the box takes the caret as soon as it exists; without, it leaves the focus where it is', async () => {
  const editor = (autoFocus: boolean) => <PromptEditor key={String(autoFocus)} onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} autoFocus={autoFocus} />
  const { rerender } = render(editor(false))
  await waitFor(() => expect(document.querySelector('[role="textbox"]')).toBeTruthy())
  // Long past the moment Tiptap would focus a box made with autoFocus.
  await act(() => new Promise(resolve => setTimeout(resolve, 100)))
  expect(document.activeElement).toBe(document.body)
  rerender(editor(true))
  await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('textbox'))
})

test('a box opened with autoFocus leaves the keyboard to a control that took it before the box was ready: the question a page opens on', async () => {
  render(
    <>
      <button type="button">Left</button>
      <PromptEditor onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} autoFocus />
    </>,
  )
  const question = document.querySelector('button')!
  question.focus()
  await waitFor(() => expect(document.querySelector('[role="textbox"]')).toBeTruthy())
  // Long past the moment the box would take the caret.
  await act(() => new Promise(resolve => setTimeout(resolve, 100)))
  expect(document.activeElement).toBe(question)
})

test('a box drawn long after its page opened, its code still loading, leaves the keyboard where the person put it meanwhile', async () => {
  const page = (loaded: boolean) => (
    <>
      <button type="button">Add a project</button>
      {loaded && <PromptEditor onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} autoFocus />}
    </>
  )
  const { rerender } = render(page(false))
  const add = document.querySelector('button')!
  add.focus()
  rerender(page(true))
  await waitFor(() => expect(document.querySelector('[role="textbox"]')).toBeTruthy())
  // Long past the moment the box would take the caret.
  await act(() => new Promise(resolve => setTimeout(resolve, 100)))
  expect(document.activeElement).toBe(add)
})

test.each([['an empty box', undefined], ['a box with a kept draft', 'a kept draft']])('%s leaves the keyboard to a control that takes it in the frame before the caret moves', async (_box, initialText) => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
  try {
    render(
      <>
        <button type="button">Add a project</button>
        <PromptEditor onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} autoFocus {...(initialText ? { initialText } : {})} />
      </>,
    )
    // The box is there and about to take the caret, at the next frame.
    await waitFor(() => expect(document.querySelector('[role="textbox"]')).toBeTruthy())
    await waitFor(() => expect(frames.length).toBeGreaterThan(0))
    const add = document.querySelector('button')!
    add.focus()
    act(() => frames.splice(0).forEach(frame => frame(0)))
    expect(document.activeElement).toBe(add)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('the box opens with the caret at its end, and a caret moved before the box has the keyboard stays', async () => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame))
  try {
    render(<PromptEditor onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} autoFocus initialText="a kept draft" />)
    const box = await waitFor(() => {
      const el = document.querySelector<HTMLElement & { editor: Editor }>('[role="textbox"]')
      if (el?.textContent !== 'a kept draft') throw new Error('not seeded yet')
      return el
    })
    expect(box.editor.state.selection.from).toBe('a kept draft'.length + 1)
    act(() => void box.editor.commands.setTextSelection(3))
    act(() => frames.splice(0).forEach(frame => frame(0)))
    expect(document.activeElement).toBe(box)
    expect(box.editor.state.selection.from).toBe(3)
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a text the box opens with takes the caret, unless it is told not to', async () => {
  const editor = (initialFocus: boolean) => <PromptEditor key={String(initialFocus)} onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} initialText="a kept draft" initialFocus={initialFocus} />
  const { rerender } = render(editor(false))
  await waitFor(() => expect(document.querySelector('[role="textbox"]')?.textContent).toBe('a kept draft'))
  await act(() => new Promise(resolve => setTimeout(resolve, 100)))
  expect(document.activeElement).toBe(document.body)
  rerender(editor(true))
  await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('textbox'))
  expect(document.activeElement?.textContent).toBe('a kept draft')
})

test('a text the box opens with over a draft: one undo brings the draft back', async () => {
  render(<PromptEditor onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} initialText="the handed prompt" replacedText="my own draft" />)
  const box = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('[role="textbox"]')
    if (el?.textContent !== 'the handed prompt') throw new Error('not seeded yet')
    return el
  })
  fireEvent.keyDown(box, { key: 'z', ctrlKey: true })
  expect(box.textContent).toBe('my own draft')
  fireEvent.keyDown(box, { key: 'z', ctrlKey: true })
  expect(box.textContent).toBe('my own draft')
})

test('the box is called what it takes: a prompt unless told otherwise', async () => {
  const { rerender } = render(<PromptEditor key="a" onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} />)
  await waitFor(() => expect(document.querySelector('[role="textbox"]')?.getAttribute('aria-label')).toBe('Prompt'))
  rerender(<PromptEditor key="b" onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} label="Message" />)
  await waitFor(() => expect(document.querySelector('[role="textbox"]')?.getAttribute('aria-label')).toBe('Message'))
})

describe('Enter sends the prompt (#1510)', () => {
  test('switching the editor off and on again is no edit: no change is told', async () => {
    const onChange = vi.fn()
    const editor = (disabled: boolean) => <PromptEditor onChange={onChange} onSubmit={vi.fn()} projects={[]} disabled={disabled} />
    const { rerender } = render(editor(false))
    await waitFor(() => expect(document.querySelector('[role="textbox"]')).toBeTruthy())
    onChange.mockClear()
    rerender(editor(true))
    rerender(editor(false))
    await act(async () => {})
    expect(document.querySelector('[role="textbox"]')!.getAttribute('contenteditable')).toBe('true')
    expect(onChange).not.toHaveBeenCalled()
  })

  test('plain Enter submits; Shift+Enter and Alt+Enter do not', async () => {
    const { box, onSubmit } = await renderEditor()
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    fireEvent.keyDown(box, { key: 'Enter', altKey: true })
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  test('on a phone, whose keyboard has no Shift+Enter, Enter starts a new line; a touch screen as wide as a tablet still sends', async () => {
    const screenIs = (...has: string[]) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: has.includes(query), media: query, addEventListener: () => {}, removeEventListener: () => {} }))
    try {
      screenIs('(pointer: coarse)', '(width < 48rem)')
      const { box, onSubmit } = await renderEditor()
      fireEvent.keyDown(box, { key: 'Enter' })
      expect(onSubmit).not.toHaveBeenCalled()
      expect(box.querySelectorAll('br:not(.ProseMirror-trailingBreak)')).toHaveLength(1)
      screenIs('(pointer: coarse)')
      fireEvent.keyDown(box, { key: 'Enter' })
      screenIs('(width < 48rem)')
      fireEvent.keyDown(box, { key: 'Enter' })
      expect(onSubmit).toHaveBeenCalledTimes(2)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  test('an Enter the editor hands over by itself, as on an iPad, is the Enter that was pressed: alone it sends, with Shift it starts a new line', async () => {
    const { box, onSubmit } = await renderEditor()
    const { view } = (box as HTMLElement & { editor: Editor }).editor
    // As prosemirror-view makes one (its `keyEvent`): an event that says the key and no more, a new one for each handler.
    const handedOver = () => act(() => void view.someProp('handleKeyDown', handle => handle(view, Object.assign(new Event('keydown'), { key: 'Enter', code: 'Enter', keyCode: 13 }) as KeyboardEvent)))
    fireEvent.keyDown(box, { key: 'Shift', shiftKey: true })
    handedOver()
    expect(onSubmit).not.toHaveBeenCalled()
    expect(box.querySelectorAll('br:not(.ProseMirror-trailingBreak)')).toHaveLength(1)
    fireEvent.keyDown(box, { key: 'a' })
    handedOver()
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  test('Cmd/Ctrl+Enter submits for later, as Claude Code\'s "queue for later"; Enter does not', async () => {
    const { box, onSubmit } = await renderEditor()
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true })
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    expect(onSubmit.mock.calls).toEqual([[true], [true]])
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSubmit.mock.calls[2]).toEqual([])
  })

  test('Enter is left to an open suggestion menu (aria-expanded), which uses it to pick', async () => {
    const { box, onSubmit } = await renderEditor()
    // The suggestion render marks the editor while its menu is visible; the guard reads that mark.
    box.setAttribute('aria-expanded', 'true')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSubmit).not.toHaveBeenCalled()
    box.setAttribute('aria-expanded', 'false')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  test('Enter during IME composition is not a send', async () => {
    const { box, onSubmit } = await renderEditor()
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
    expect(onSubmit).not.toHaveBeenCalled()
  })
})

describe('the `/` menu closes once a command is in the box', () => {
  async function renderWithCommands() {
    const ref = createRef<PromptEditorHandle>()
    render(
      <PromptEditor
        ref={ref}
        onChange={vi.fn()}
        onSubmit={vi.fn()}
        projects={[]}
        entries={['research', 'readability'].map(name => ({ id: name, label: `/${name}`, text: `/${name} `, from: '@acme/skills/commands' }))}
      />,
    )
    const box = await waitFor(() => {
      const el = document.querySelector('[role="textbox"]')
      if (!el) throw new Error('editor not mounted yet')
      return el as HTMLElement
    })
    return { box, editor: ref.current! }
  }

  test('a partly typed command opens the menu', async () => {
    const { box, editor } = await renderWithCommands()
    act(() => void editor.loadTemplate('/re'))
    await waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('true'))
  })

  test('a picked command loads with its trailing space, and the menu stays closed', async () => {
    const { box, editor } = await renderWithCommands()
    act(() => void editor.loadTemplate('/research '))
    await new Promise(r => setTimeout(r, 50))
    expect(box.getAttribute('aria-expanded')).not.toBe('true')
    expect(box.textContent).toBe('/research ')
  })

  test('a command typed in full closes the menu', async () => {
    const { box, editor } = await renderWithCommands()
    act(() => void editor.loadTemplate('/re'))
    await waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('true'))
    act(() => void editor.loadTemplate('/research'))
    await waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('false'))
  })
})

test('two projects of one name are told apart in the `@` menu and in the text, and a mention deleted takes its own project out of the Context (#3080)', async () => {
  const projects = ['brillout', 'openagt'].map((owner): ProjectSummary => ({ id: owner, name: 'skills', path: `/repos/${owner}`, remote: `github.com/${owner}/skills`, addedAt: '2026-01-01T00:00:00.000Z' }))
  const ref = createRef<PromptEditorHandle>()
  const [onChange, onMentionProject, onMentionRemoved] = [vi.fn(), vi.fn(), vi.fn()]
  render(
    <ProjectLabelsContext.Provider value={projectLabels(projects)}>
      <PromptEditor ref={ref} onChange={onChange} onSubmit={vi.fn()} projects={projects} onMentionProject={onMentionProject} onMentionRemoved={onMentionRemoved} />
    </ProjectLabelsContext.Provider>,
  )
  await waitFor(() => expect(document.querySelector('[role="textbox"]')).toBeTruthy())
  act(() => void ref.current!.loadTemplate('@ski'))
  expect(await screen.findByText('@brillout/skills')).toBeTruthy()
  fireEvent.mouseDown(screen.getByText('@openagt/skills'))
  expect(onMentionProject).toHaveBeenCalledWith('/repos/openagt')
  expect(String(onChange.mock.lastCall![0]).trim()).toBe('@openagt/skills')
  act(() => void ref.current!.clear())
  expect(onMentionRemoved.mock.calls).toEqual([['/repos/openagt']])
})

test('the `#` menu opens after an opening bracket too, the file called what was typed first', async () => {
  const ref = createRef<PromptEditorHandle>()
  render(<PromptEditor ref={ref} onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} files={['e2e/smoke-jump.test.ts', 'lib/jump.ts']} />)
  const box = await waitFor(() => {
    const el = document.querySelector('[role="textbox"]')
    if (!el) throw new Error('editor not mounted yet')
    return el as HTMLElement
  })
  act(() => void ref.current!.loadTemplate('Rename it (see #jum'))
  await waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('true'))
  expect(screen.getAllByRole('option').map(row => row.textContent)).toEqual([expect.stringContaining('jump.ts'), expect.stringContaining('smoke-jump.test.ts')])
  // Within a word it is no trigger: an issue's number, a page's place.
  act(() => void ref.current!.loadTemplate('repo#jum'))
  await waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('false'))
})

describe('words given back after the draft (append)', () => {
  async function renderDraft() {
    const ref = createRef<PromptEditorHandle>()
    const onChange = vi.fn()
    const onMentionRemoved = vi.fn()
    render(<PromptEditor ref={ref} onChange={onChange} onSubmit={vi.fn()} onMentionRemoved={onMentionRemoved} projects={[]} />)
    const box = await waitFor(() => {
      const el = document.querySelector('[role="textbox"]')
      if (!el) throw new Error('editor not mounted yet')
      return el as HTMLElement & { editor: Editor }
    })
    return { box, editor: box.editor, handle: ref.current!, onChange, onMentionRemoved }
  }
  const said = (onChange: ReturnType<typeof vi.fn>) => onChange.mock.calls.at(-1)![0]

  test('they go after the draft as lines of their own, and a caret in its middle stays where it was', async () => {
    const { editor, handle, onChange } = await renderDraft()
    act(() => void editor.commands.insertContent('first draft words'))
    act(() => void editor.commands.setTextSelection(4))
    act(() => handle.append('the words it never read'))
    expect(said(onChange)).toBe('first draft words\n\nthe words it never read')
    expect([editor.state.selection.from, editor.state.selection.to]).toEqual([4, 4])
  })

  test('a range selected in the draft stays selected', async () => {
    const { editor, handle } = await renderDraft()
    act(() => void editor.commands.insertContent('first draft words'))
    act(() => void editor.commands.setTextSelection({ from: 2, to: 8 }))
    act(() => handle.append('the words it never read'))
    expect([editor.state.selection.from, editor.state.selection.to]).toEqual([2, 8])
  })

  test('a chip in the draft stays a chip, and what it added to the Context stays', async () => {
    const { box, editor, handle, onChange, onMentionRemoved } = await renderDraft()
    act(() => void editor.commands.insertContent([{ type: 'text', text: 'look at ' }, { type: 'token', attrs: { kind: 'file', label: '#src/a.ts', text: '#src/a.ts' } }, { type: 'text', text: ' first' }]))
    act(() => handle.append('the words it never read'))
    expect(box.querySelectorAll('[data-token]').length).toBe(1)
    expect(onMentionRemoved).not.toHaveBeenCalled()
    expect(said(onChange)).toBe('look at #src/a.ts first\n\nthe words it never read')
  })

  test('a draft cleared and restored comes back after what was typed since, its chip a chip again', async () => {
    const { box, editor, handle, onChange, onMentionRemoved } = await renderDraft()
    act(() => void editor.commands.insertContent([{ type: 'text', text: 'look at ' }, { type: 'token', attrs: { kind: 'file', label: '#src/a.ts', text: '#src/a.ts' } }, { type: 'text', text: ' first' }]))
    let draft!: PromptDraft
    act(() => void (draft = handle.clear()))
    // Emptied as at any deletion: the chip's Context goes with it.
    expect(onMentionRemoved).toHaveBeenCalledWith('src/a.ts')
    act(() => void editor.commands.insertContent('and then'))
    act(() => handle.restore(draft))
    expect(box.querySelectorAll('[data-token]').length).toBe(1)
    expect(said(onChange)).toBe('and then\n\nlook at #src/a.ts first')
    act(() => void editor.commands.clearContent(true))
    act(() => handle.restore(draft))
    expect(said(onChange)).toBe('look at #src/a.ts first')
  })

  test.each(['a < b & c > d', 'run `pnpm test` & see', '- one\n- two'])('they read as typed, as the same words loaded into the box read: %s', async words => {
    const { box, editor, handle, onChange } = await renderDraft()
    act(() => void editor.commands.insertContent('first draft words'))
    act(() => handle.append(words))
    const appended = { text: editor.getText(), markdown: said(onChange) }
    expect(box.textContent).not.toMatch(/&(lt|gt|amp);/)
    act(() => void handle.loadTemplate(`first draft words\n\n${words}`, false))
    expect(appended).toEqual({ text: editor.getText(), markdown: said(onChange) })
  })

  test('an image in them is its words, as it was written: the box draws none, and drops none', async () => {
    const { box, handle, onChange } = await renderDraft()
    const words = 'Show me (1) ![logo](logo.svg) (2) ![npm](https://img.shields.io/npm/v/vike.svg "npm")'
    act(() => void handle.loadTemplate(words, false))
    expect(box.textContent).toBe(words)
    expect(said(onChange)).toBe(words)
  })

  test('one undo takes them out again; in an empty box they are all there is', async () => {
    const { box, editor, handle, onChange } = await renderDraft()
    act(() => void editor.commands.insertContent('first draft words'))
    act(() => handle.append('the words it never read'))
    fireEvent.keyDown(box, { key: 'z', ctrlKey: true })
    expect(box.textContent).toBe('first draft words')
    act(() => void editor.commands.clearContent(true))
    act(() => handle.append('the words it never read'))
    expect(said(onChange)).toBe('the words it never read')
  })
})

describe('what the box sends is the text as typed', () => {
  async function renderBox() {
    const onChange = vi.fn()
    render(<PromptEditor onChange={onChange} onSubmit={vi.fn()} projects={[]} />)
    const box = await waitFor(() => {
      const el = document.querySelector('[role="textbox"]')
      if (!el) throw new Error('editor not mounted yet')
      return el as HTMLElement & { editor: Editor }
    })
    // Typed: words go in as text, never read as markdown or HTML on the way in.
    const type = (text: string) => act(() => void box.editor.commands.insertContent({ type: 'text', text }))
    return { box, type, sent: () => onChange.mock.calls.at(-1)![0] as string }
  }

  test('a path under the home folder, a name with underscores and a star, and a tag keep no backslash nor entity', async () => {
    const { type, sent } = await renderBox()
    type('Recording: ~/Movies/a.mov, GIT_AUTHOR_* and GIT_COMMITTER_*, then [x] <div> & `a_b`')
    expect(sent()).toBe('Recording: ~/Movies/a.mov, GIT_AUTHOR_* and GIT_COMMITTER_*, then [x] <div> & `a_b`')
  })

  test('a line broken with Shift+Enter is a newline, with no backslash ending the line before it', async () => {
    const { box, type, sent } = await renderBox()
    type('first line')
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    type('second line')
    expect(sent()).toBe('first line\nsecond line')
  })

  test('what the box marks as markdown is still written as markdown', async () => {
    const { box, sent } = await renderBox()
    act(() => void box.editor.commands.insertContent([{ type: 'text', text: 'keep ' }, { type: 'text', text: 'this', marks: [{ type: 'bold' }] }, { type: 'text', text: ' in ~/a' }]))
    expect(sent()).toBe('keep **this** in ~/a')
  })
})

describe('the way out of a quote (#2538)', () => {
  async function renderQuote() {
    const onChange = vi.fn()
    render(<PromptEditor onChange={onChange} onSubmit={vi.fn()} projects={[]} />)
    const box = await waitFor(() => {
      const el = document.querySelector('[role="textbox"]')
      if (!el) throw new Error('editor not mounted yet')
      return el as HTMLElement & { editor: Editor }
    })
    // A quote, its next line begun with Shift+Enter: the caret on that empty line, in the quote.
    act(() => void box.editor.chain().setContent({ type: 'doc', content: [{ type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 're-run the suites' }] }] }] }).focus('end').run())
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    return { box, sent: () => onChange.mock.calls.at(-1)![0] as string }
  }

  test("Backspace on the quote's empty last line takes the caret out of the quote, under it", async () => {
    const { box, sent } = await renderQuote()
    expect(box.querySelector('blockquote br:not(.ProseMirror-trailingBreak)')).toBeTruthy()
    fireEvent.keyDown(box, { key: 'Backspace' })
    expect(box.querySelector('blockquote')?.textContent).toBe('re-run the suites')
    expect(box.querySelector('blockquote br:not(.ProseMirror-trailingBreak)')).toBeNull()
    act(() => void box.editor.commands.insertContent({ type: 'text', text: 'then say how it went' }))
    expect(box.editor.state.selection.$from.depth).toBe(1)
    expect(sent()).toBe('> re-run the suites\n\nthen say how it went')
  })

  test("Backspace on a line of the quote with words on it is the editor's own: the line stays in the quote", async () => {
    const { box } = await renderQuote()
    act(() => void box.editor.commands.insertContent({ type: 'text', text: 'and the lint' }))
    fireEvent.keyDown(box, { key: 'Backspace' })
    expect(box.querySelectorAll('blockquote')).toHaveLength(1)
    expect(box.querySelector('blockquote')?.textContent).toBe('re-run the suitesand the lint')
    expect(box.querySelector(':scope > p')).toBeNull()
  })
})

describe('a list is written with Shift+Enter (#3162)', () => {
  async function renderBox() {
    const onChange = vi.fn()
    render(<PromptEditor onChange={onChange} onSubmit={vi.fn()} projects={[]} autoFocus />)
    const box = await waitFor(() => {
      const el = document.querySelector('[role="textbox"]')
      if (!el) throw new Error('editor not mounted yet')
      return el as HTMLElement & { editor: Editor }
    })
    // Typed a character at a time, as the browser hands them over: what a marker turns into is part of what is tested.
    const type = (text: string) =>
      act(() => {
        for (const char of text) {
          const { view } = box.editor
          const { from, to } = view.state.selection
          if (!view.someProp('handleTextInput', handle => handle(view, from, to, char, () => view.state.tr.insertText(char, from, to)))) view.dispatch(view.state.tr.insertText(char, from, to))
        }
      })
    const newLine = () => void fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    const backspace = () => void fireEvent.keyDown(box, { key: 'Backspace' })
    const items = () => [...box.querySelectorAll('li')].map(item => item.textContent)
    return { box, type, newLine, backspace, items, sent: () => onChange.mock.calls.at(-1)![0] as string }
  }

  test('each Shift+Enter starts the next item, beside the one before and not within it', async () => {
    const { box, type, newLine, items, sent } = await renderBox()
    type('1. one')
    newLine()
    type('two')
    newLine()
    type('three')
    expect(items()).toEqual(['one', 'two', 'three'])
    expect(box.querySelectorAll('ol')).toHaveLength(1)
    expect(sent()).toBe('1. one\n2. two\n3. three')
  })

  test('a number typed out of habit, where the list wrote it already, is not there twice; another number is kept as typed', async () => {
    const { type, newLine, sent } = await renderBox()
    type('1. one')
    newLine()
    type('2. two')
    newLine()
    type('7. three')
    expect(sent()).toBe('1. one\n2. two\n3. 7. three')
  })

  test('a bullet list goes on the same way', async () => {
    const { type, newLine, sent } = await renderBox()
    type('- one')
    newLine()
    type('- two')
    expect(sent()).toBe('- one\n- two')
  })

  test('a list starts under a line of words too, the number it starts with kept', async () => {
    const { box, type, newLine, items, sent } = await renderBox()
    type('Fix these:')
    newLine()
    type('3. one')
    newLine()
    type('two')
    expect(box.querySelector(':scope > p')?.textContent).toBe('Fix these:')
    expect(items()).toEqual(['one', 'two'])
    expect(sent()).toBe('Fix these:\n\n3. one\n4. two')
  })

  test.each(['Shift+Enter', 'Backspace'])('%s on the empty last item leaves the list', async key => {
    const { type, newLine, backspace, items, sent } = await renderBox()
    type('1. one')
    newLine()
    if (key === 'Backspace') backspace()
    else newLine()
    type('and then')
    expect(items()).toEqual(['one'])
    expect(sent()).toBe('1. one\n\nand then')
  })

  test('Backspace right after a marker became a list gives the marker back as typed', async () => {
    const { box, type, backspace } = await renderBox()
    type('1. ')
    expect(box.querySelector('ol')).toBeTruthy()
    backspace()
    expect(box.querySelector('ol')).toBeNull()
    expect(box.textContent).toBe('1. ')
  })
})

describe('the placeholder is drawn on the empty line, where the first typed character will be', () => {
  async function renderBox(placeholder?: string) {
    const box = (words?: string) => <PromptEditor onChange={vi.fn()} onSubmit={vi.fn()} projects={[]} {...(words !== undefined ? { placeholder: words } : {})} />
    const { rerender } = render(box(placeholder))
    const el = await waitFor(() => {
      const found = document.querySelector('[role="textbox"]')
      if (!found) throw new Error('editor not mounted yet')
      return found as HTMLElement & { editor: Editor }
    })
    const said = () => [...el.querySelectorAll('.pe-placeholder')].map(line => [line.parentElement === el ? 'box' : line.parentElement!.tagName.toLowerCase(), line.getAttribute('data-placeholder')])
    return { el, said, rerender: (words: string) => rerender(box(words)) }
  }

  test('on the empty box\'s line; gone once anything is typed', async () => {
    const { el, said } = await renderBox()
    await waitFor(() => expect(said()).toEqual([['box', 'Describe what to do…']]))
    act(() => void el.editor.commands.insertContent({ type: 'text', text: 'x' }))
    expect(said()).toEqual([])
  })

  test('an empty quote says it on its own line, after its bar (#2538): the box has no other placeholder', async () => {
    const { el, said } = await renderBox()
    act(() => void el.editor.commands.setContent({ type: 'doc', content: [{ type: 'blockquote', content: [{ type: 'paragraph' }] }] }))
    expect(said()).toEqual([['blockquote', 'Describe what to do…']])
    // A quote with a line in it is no empty box.
    act(() => void el.editor.commands.insertContent({ type: 'text', text: 're-run the suites' }))
    expect(said()).toEqual([])
  })

  test('new words given to the box are said at once', async () => {
    const { said, rerender } = await renderBox('Message the agent…')
    await waitFor(() => expect(said()).toEqual([['box', 'Message the agent…']]))
    rerender('Or answer in your own words…')
    await waitFor(() => expect(said()).toEqual([['box', 'Or answer in your own words…']]))
  })
})

describe('a text pasted, loaded or typed reaches the agent as it was', () => {
  // jsdom lays nothing out, and the editor measures where the caret is to scroll to it after a paste.
  beforeEach(() => void Object.assign(Range.prototype, { getClientRects: () => [], getBoundingClientRect: () => new DOMRect(0, 0, 0, 0) }))
  afterEach(() => {
    delete (Range.prototype as Partial<Range>).getClientRects
    delete (Range.prototype as Partial<Range>).getBoundingClientRect
  })

  async function renderBox() {
    const ref = createRef<PromptEditorHandle>()
    const onChange = vi.fn()
    render(<PromptEditor ref={ref} onChange={onChange} onSubmit={vi.fn()} projects={[]} autoFocus />)
    const box = await waitFor(() => {
      const el = document.querySelector('[role="textbox"]')
      if (!el) throw new Error('editor not mounted yet')
      return el as HTMLElement & { editor: Editor }
    })
    // It takes the caret a moment later: typed and pasted before that, the editor would now and then not measure where the caret is.
    await waitFor(() => expect(document.activeElement).toBe(box))
    // Typed a character at a time, as the browser hands them over.
    const type = (text: string) =>
      act(() => {
        for (const char of text) {
          const { view } = box.editor
          const { from, to } = view.state.selection
          if (!view.someProp('handleTextInput', handle => handle(view, from, to, char, () => view.state.tr.insertText(char, from, to)))) view.dispatch(view.state.tr.insertText(char, from, to))
        }
      })
    const paste = (text: string, html = '') => void fireEvent.paste(box, { clipboardData: { files: [], types: ['text/plain'], getData: (type: string) => ({ 'text/html': html, 'text/plain': text })[type] ?? '' } })
    return { box, handle: ref.current!, type, paste, sent: () => onChange.mock.calls.at(-1)![0] as string }
  }

  const TEXTS = [
    'see [the docs](https://a.b/c) and https://a.b/c_d_e',
    '| a | b |\n| --- | --- |\n| 1 | 2 |',
    'if (a) {\n    b()\n\tc()\n}',
    '--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-old\n+new',
    'match \\d+\\. in `a\\b`',
    'select * from a where b * c > 2',
    '1) one\n2) two\n\n\n* star\n+ plus',
    '# Title\n\n- one\n- two\n\n> quoted\n\n```js\nrun()\n```',
    '__init__.py and **bold** and _this_',
    '<div>\n  <b>x</b> &amp; y\n</div>',
  ]
  test.each(TEXTS)('%j, pasted and loaded', async text => {
    const { box, handle, paste, sent } = await renderBox()
    paste(text)
    expect(sent()).toBe(text)
    act(() => void box.editor.commands.clearContent(true))
    act(() => void handle.loadTemplate(text))
    expect(sent()).toBe(text)
    act(() => void box.editor.commands.setContent('before'))
    act(() => handle.append(text))
    expect(sent()).toBe(`before\n\n${text}`)
  })

  test('markdown the box writes back as it was is still drawn as markdown', async () => {
    const { box, paste } = await renderBox()
    paste('- one\n- **two**')
    expect(box.querySelectorAll('li')).toHaveLength(2)
    expect(box.querySelector('strong')?.textContent).toBe('two')
  })

  test('cells of a spreadsheet and lines of a code editor are their text; a page\u2019s words keep their marks', async () => {
    const { box, paste, sent } = await renderBox()
    paste('a\tb\n1\t2', '<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>')
    expect(sent()).toBe('a\tb\n1\t2')
    act(() => void box.editor.commands.clearContent(true))
    paste('if (a) {\n  b()\n}', '<div style="white-space: pre;"><div>if (a) {</div><div>  b()</div><div>}</div></div>')
    expect(sent()).toBe('if (a) {\n  b()\n}')
    act(() => void box.editor.commands.clearContent(true))
    paste('one two', '<p style="white-space: pre-wrap">one <b>two</b></p>')
    expect(sent()).toBe('one **two**')
  })

  test('typed, a name with underscores and a product keep them; stars around words still make them bold and italic', async () => {
    const { box, type, sent } = await renderBox()
    type('fix __init__.py, 2 * 3 * 4 and _this_ ')
    expect(sent().trim()).toBe('fix __init__.py, 2 * 3 * 4 and _this_')
    expect(box.querySelector('strong, em')).toBeNull()
    type('**bold** *it*')
    expect([box.querySelector('strong')?.textContent, box.querySelector('em')?.textContent]).toEqual(['bold', 'it'])
    expect(sent()).toBe('fix __init__.py, 2 * 3 * 4 and _this_ **bold** *it*')
  })

  test('three backticks on a line of their own, then Enter, end a code block; Enter anywhere else in it is a new line', async () => {
    const { box, type, sent } = await renderBox()
    type('```js ')
    type('run()')
    fireEvent.keyDown(box, { key: 'Enter' })
    type('```')
    expect(box.querySelector('pre')?.textContent).toBe('run()\n```')
    fireEvent.keyDown(box, { key: 'Enter' })
    type('then this')
    expect(sent()).toBe('```js\nrun()\n```\n\nthen this')
  })

  test('copied out of the box, a list keeps its marks, and words of one line are the words', async () => {
    const { box, handle } = await renderBox()
    act(() => void handle.loadTemplate('1. one\n2. two'))
    const copied = (from: number, to: number) => {
      const put: Record<string, string> = {}
      act(() => void box.editor.commands.setTextSelection({ from, to }))
      fireEvent.copy(box, { clipboardData: { clearData: () => {}, setData: (type: string, data: string) => void (put[type] = data) } })
      return put['text/plain']
    }
    expect(copied(1, box.editor.state.doc.content.size)).toBe('1. one\n2. two')
    expect(copied(3, 6)).toBe('one')
  })
})
