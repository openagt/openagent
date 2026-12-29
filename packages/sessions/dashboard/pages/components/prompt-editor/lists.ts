import { Extension, InputRule, type Editor } from '@tiptap/core'
import type { NodeType, ResolvedPos } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { findWrapping } from '@tiptap/pm/transform'

// Lists written with Shift+Enter (#3162). Enter sends, so Shift+Enter is what starts a list's next
// item: as a line break it stayed in the item, and a `2.` typed there read as a part of `1.`.

/** Whether the position is in an item's own words: not in a quote or a code block the item holds. */
function inItem($from: ResolvedPos): boolean {
  return $from.parent.type.name === 'paragraph' && $from.depth >= 2 && $from.node(-1).type.name === 'listItem'
}

/** Whether the caret is in its list's last item, and nothing is in that item. */
function onEmptyLastItem({ state }: Editor): boolean {
  const { $from, empty } = state.selection
  return empty && inItem($from) && $from.node(-1).childCount === 1 && $from.parent.content.size === 0 && $from.index(-2) === $from.node(-2).childCount - 1
}

/** A marker typed at the start of an item that has it already, such as `2. ` in the second item, is dropped: the list wrote it. */
function dropRepeatedMarker(find: RegExp, isItsOwn: (typed: string, $from: ResolvedPos) => boolean): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range, match }) => {
      const $from = state.doc.resolve(range.from)
      if (!inItem($from) || $from.index(-1) !== 0 || !isItsOwn(match[1]!, $from)) return null
      state.tr.delete(range.from, range.to)
    },
  })
}

/** A marker typed on a paragraph's last line, after a Shift+Enter, starts a list there, as it does on the box's first line. */
function listAfterBreak(find: RegExp, type: NodeType, attrsOf: (typed: string) => Record<string, unknown>): InputRule {
  return new InputRule({
    find,
    handler: ({ state, range, match }) => {
      const $from = state.doc.resolve(range.from)
      if ($from.parent.type.name !== 'paragraph' || inItem($from) || range.to !== $from.end()) return null
      const { tr } = state
      // The match starts at the break: the marker's line becomes a paragraph of its own, then the list's first item.
      tr.delete(range.from, range.to).split(range.from)
      const line = tr.doc.resolve(range.from + 2).blockRange()
      const wrapping = line && findWrapping(line, type, attrsOf(match[1]!))
      if (!line || !wrapping) return null
      tr.wrap(line, wrapping)
      tr.setSelection(TextSelection.near(tr.doc.resolve(range.from + 2)))
    },
  })
}

export const Lists = Extension.create({
  name: 'lists',
  // Before the editor's own Shift+Enter, which breaks the line, and its own Backspace, which moves an empty item into the one before.
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      // The next item; on an empty last item, out of the list.
      'Shift-Enter': ({ editor }) => {
        if (!inItem(editor.state.selection.$from)) return false
        return editor.commands.first(({ commands }) => [() => commands.splitListItem('listItem'), () => commands.liftEmptyBlock()])
      },
      Backspace: ({ editor }) => {
        if (!onEmptyLastItem(editor)) return false
        // Right after a typed `1. ` became a list, Backspace gives the typed characters back, as everywhere.
        return editor.commands.first(({ commands }) => [() => commands.undoInputRule(), () => commands.liftListItem('listItem')])
      },
    }
  },
  addInputRules() {
    const { orderedList, bulletList } = this.editor.schema.nodes
    return [
      dropRepeatedMarker(/^(\d+)\.\s$/, (typed, $from) => {
        const list = $from.node(-2)
        return list.type === orderedList && Number(list.attrs.start) + $from.index(-2) === Number(typed)
      }),
      dropRepeatedMarker(/^([-+*])\s$/, (_, $from) => $from.node(-2).type === bulletList),
      listAfterBreak(/\n(\d+)\.\s$/, orderedList!, typed => ({ start: Number(typed) })),
      listAfterBreak(/\n([-+*])\s$/, bulletList!, () => ({})),
    ]
  },
})
