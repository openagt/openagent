import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { createRef } from 'react'
import type { Editor } from '@tiptap/core'

// The composer over the real Tiptap editor: what its handle does to what is in the box, which
// Composer.test.tsx, with its stand-in editor, cannot see. The daemon's reads are stubbed as there.
vi.mock('../../../../ui/dashboard/lib/preferences.js', () => ({
  usePreferences: () => ({}),
  usePreferencesLoaded: () => true,
  updatePreferences: vi.fn(),
  useActiveProjectId: () => 'p1',
}))
vi.mock('../../../../ui/dashboard/lib/editors.js', () => ({ useDetectedEditors: () => [] }))
vi.mock('../../../../ui/dashboard/rpc/projects.js', () => ({ onProjects: () => Promise.resolve([]), onCommands: vi.fn(async () => ({ commands: [] })) }))

const { Composer } = await import('./Composer.js')
const { keepDraft, keptDraft } = await import('../../../../ui/dashboard/lib/draft-handoff.js')
type ComposerHandle = import('./Composer.js').ComposerHandle

beforeEach(() => {
  localStorage.clear()
})
afterEach(cleanup)

async function renderBox() {
  const handle = createRef<ComposerHandle>()
  render(<Composer ref={handle} files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" inAgent />)
  const box = (await screen.findByRole('textbox', { name: 'Message' })) as HTMLElement & { editor: Editor }
  act(() => void box.editor.commands.insertContent('first draft words'))
  return { handle: handle.current!, box, editor: box.editor }
}

describe('a session\'s box while a message goes', () => {
  test('takes what is typed', async () => {
    render(<Composer files={[]} onSubmit={vi.fn()} busy submitLabel="Send" submitBusyLabel="Sending…" inAgent />)
    const box = (await screen.findByRole('textbox', { name: 'Message' })) as HTMLElement & { editor: Editor }
    expect(box.editor.isEditable).toBe(true)
  })
})

describe('a message taken back to edit (edit)', () => {
  test('goes after what is typed, which stays', async () => {
    const { handle, editor } = await renderBox()
    act(() => handle.edit('race one'))
    expect(editor.storage.markdown.getMarkdown()).toBe('first draft words\n\nrace one')
  })
})

describe('words handed back to the box (append)', () => {
  test.each([
    { from: 4, to: 4 },
    { from: 2, to: 8 },
  ])('go after the draft, and the caret or the selection stays where it was: $from to $to', async selection => {
    const { handle, editor } = await renderBox()
    act(() => void editor.commands.setTextSelection(selection))
    act(() => handle.append('the words it never read'))
    expect(editor.storage.markdown.getMarkdown()).toBe('first draft words\n\nthe words it never read')
    expect([editor.state.selection.from, editor.state.selection.to]).toEqual([selection.from, selection.to])
  })

  test('read as they were typed, a "<", ">" or "&" included', async () => {
    const { handle, editor } = await renderBox()
    act(() => handle.append('a < b & c > d'))
    expect(editor.getText()).toBe('first draft words\n\na < b & c > d')
  })
})

describe('the same box open in another tab', () => {
  /** The other tab keeping `now` for the box over `was`, as the browser tells this one. */
  const otherTabKeeps = (was: string | undefined, now: string | undefined) =>
    act(() => {
      if (now === undefined) localStorage.removeItem('oa.draft:p1:run-1')
      else localStorage.setItem('oa.draft:p1:run-1', now)
      window.dispatchEvent(new StorageEvent('storage', { key: 'oa.draft:p1:run-1', oldValue: was ?? null, newValue: now ?? null, storageArea: localStorage }))
    })

  async function renderKeptBox() {
    keepDraft('p1:run-1', 'what both tabs show')
    render(<Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" inAgent draftKey="p1:run-1" />)
    const box = (await screen.findByRole('textbox', { name: 'Message' })) as HTMLElement & { editor: Editor }
    await waitFor(() => expect(box.editor.storage.markdown.getMarkdown()).toBe('what both tabs show'))
    return box.editor
  }

  test('empties when its message is sent there, so it is not sent twice, and keeps nothing back', async () => {
    const editor = await renderKeptBox()
    otherTabKeeps('what both tabs show', undefined)
    expect(editor.storage.markdown.getMarkdown()).toBe('')
    expect(keptDraft('p1:run-1')).toBeUndefined()
  })

  test('shows what is typed there, then what is typed here is kept for both', async () => {
    const editor = await renderKeptBox()
    otherTabKeeps('what both tabs show', 'what both tabs show and more')
    expect(editor.storage.markdown.getMarkdown()).toBe('what both tabs show and more')
    act(() => void editor.commands.insertContent(' here'))
    expect(keptDraft('p1:run-1')).toBe('what both tabs show and more here')
  })

  test('an empty box takes what is typed there', async () => {
    render(<Composer files={[]} onSubmit={vi.fn()} busy={false} submitLabel="Send" submitBusyLabel="Sending…" inAgent draftKey="p1:run-1" />)
    const box = (await screen.findByRole('textbox', { name: 'Message' })) as HTMLElement & { editor: Editor }
    otherTabKeeps(undefined, 'started there')
    expect(box.editor.storage.markdown.getMarkdown()).toBe('started there')
  })

  test('edited here since, it is left alone, and keeps what it shows once edited again', async () => {
    const editor = await renderKeptBox()
    act(() => void editor.commands.insertContent(' edited here'))
    otherTabKeeps('what both tabs show', undefined)
    expect(editor.storage.markdown.getMarkdown()).toBe('what both tabs show edited here')
    act(() => void editor.commands.insertContent('!'))
    expect(keptDraft('p1:run-1')).toBe('what both tabs show edited here!')
  })

  test('another box\'s draft changing leaves it alone', async () => {
    const editor = await renderKeptBox()
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'oa.draft:p1:run-2', oldValue: 'what both tabs show', newValue: null, storageArea: localStorage }))
    })
    expect(editor.storage.markdown.getMarkdown()).toBe('what both tabs show')
  })
})
