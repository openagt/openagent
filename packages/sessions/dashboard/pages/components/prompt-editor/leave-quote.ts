import { Extension } from '@tiptap/core'

// The way out of a quote (#2538). Enter sends, so a quote's next line is a Shift+Enter break, and
// it stays in the quote: Backspace on that empty last line took the caret back up into it, and
// nothing let the person write under the quote. Backspace there takes the empty line out of the
// quote instead, as a paragraph of its own under it. Anywhere else Backspace is the editor's own.

export const LeaveQuote = Extension.create({
  name: 'leaveQuote',
  // Before the editor's own Backspace, which deletes the break.
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection
        const inQuote = $from.parent.type.name === 'paragraph' && $from.depth >= 2 && $from.node(-1).type.name === 'blockquote'
        const onEmptyLastLine = $from.parentOffset === $from.parent.content.size && $from.nodeBefore?.type.name === 'hardBreak'
        if (!empty || !inQuote || !onEmptyLastLine) return false
        return editor
          .chain()
          .deleteRange({ from: $from.pos - 1, to: $from.pos })
          .splitBlock()
          .lift('blockquote')
          .run()
      },
    }
  },
})
