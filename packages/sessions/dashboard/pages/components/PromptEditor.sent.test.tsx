import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Editor } from '@tiptap/core'

// ↑ and ↓ in a session's box over the real Tiptap editor (#2503): the messages sent before come
// back, as Claude Code's box and T3 Code's bring them; a draft is never replaced.
vi.mock('../../../../ui/dashboard/lib/preferences.js', () => ({
  usePreferences: () => ({}),
  usePreferencesLoaded: () => true,
  updatePreferences: vi.fn(),
  useActiveProjectId: () => 'p1',
}))
vi.mock('../../../../ui/dashboard/lib/editors.js', () => ({ useDetectedEditors: () => [] }))
vi.mock('../../../../ui/dashboard/rpc/projects.js', () => ({ onProjects: () => Promise.resolve([]), onCommands: vi.fn(async () => ({ commands: [] })) }))

const { Composer } = await import('./Composer.js')

// jsdom lays nothing out, and ProseMirror measures where the caret is for a key the box leaves to it: every line is one, at the top.
const NO_RECTS = () => Object.assign([], { item: () => null }) as unknown as DOMRectList
const NO_RECT = () => new DOMRect(0, 0, 0, 0)
beforeEach(() => {
  localStorage.clear()
  Object.assign(Range.prototype, { getClientRects: NO_RECTS, getBoundingClientRect: NO_RECT })
})
afterEach(() => {
  delete (Range.prototype as Partial<Range>).getClientRects
  delete (Range.prototype as Partial<Range>).getBoundingClientRect
})
afterEach(cleanup)

const SENT = ['Fix the login', 'Now the tests\nand the docs', 'open PR now']

async function renderBox(sent: readonly string[] = SENT) {
  const onSubmit = vi.fn()
  render(<Composer files={[]} onSubmit={onSubmit} busy={false} submitLabel="Send" submitBusyLabel="Sending…" inAgent sent={sent} />)
  const box = (await screen.findByRole('textbox', { name: 'Message' })) as HTMLElement & { editor: Editor }
  const editor = box.editor
  const press = (key: 'ArrowUp' | 'ArrowDown', with_: { shiftKey?: boolean; altKey?: boolean } = {}) => act(() => void fireEvent.keyDown(box, { key, ...with_ }))
  const holds = () => editor.getText({ blockSeparator: '\n' })
  return { box, editor, press, holds, onSubmit }
}

describe("a session's box brings back the messages sent before (#2503)", () => {
  test('↑ from the empty box brings the newest, ↑ again each one before it, and stays on the oldest; ↓ goes back the other way, then to the empty box', async () => {
    const { press, holds } = await renderBox()
    press('ArrowUp')
    expect(holds()).toBe('open PR now')
    press('ArrowUp')
    expect(holds()).toBe('Now the tests\nand the docs')
    press('ArrowUp')
    expect(holds()).toBe('Fix the login')
    press('ArrowUp')
    expect(holds()).toBe('Fix the login')
    press('ArrowDown')
    expect(holds()).toBe('Now the tests\nand the docs')
    press('ArrowDown')
    press('ArrowDown')
    expect(holds()).toBe('')
  })

  test('↑ leaves the caret at the start of the message it brings back and ↓ at its end, and Enter sends it as it is', async () => {
    const { press, editor, box, onSubmit } = await renderBox()
    press('ArrowUp')
    expect(editor.state.selection.from).toBe(1)
    press('ArrowUp')
    press('ArrowDown')
    expect(editor.state.selection.from).toBe(editor.state.doc.content.size - 1)
    act(() => void fireEvent.keyDown(box, { key: 'Enter' }))
    expect(onSubmit).toHaveBeenCalledWith('open PR now', expect.anything())
  })

  test('a draft is never replaced: not one typed, nor a message brought back and then edited', async () => {
    const { press, holds, editor } = await renderBox()
    act(() => void editor.commands.insertContent('half a thought'))
    press('ArrowUp')
    expect(holds()).toBe('half a thought')
    act(() => void editor.commands.clearContent(true))
    press('ArrowUp')
    act(() => void editor.commands.insertContent('please, '))
    press('ArrowUp')
    press('ArrowDown')
    expect(holds()).toBe('please, open PR now')
  })

  test('↓ in an empty box, a key held with another, or a session with nothing sent yet leaves the box as it is', async () => {
    const { press, holds } = await renderBox()
    press('ArrowDown')
    press('ArrowUp', { shiftKey: true })
    press('ArrowUp', { altKey: true })
    expect(holds()).toBe('')
    cleanup()
    const none = await renderBox([])
    none.press('ArrowUp')
    expect(none.holds()).toBe('')
  })
})
