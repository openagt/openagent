import { Extension, type Editor } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

// The box's placeholder, on its empty line wherever that line is. It was a line laid over the box's
// top left corner, where the line is in an empty box; once "> " made the line a quote's, the quote's
// bar and the caret stood lower and to the right of it, and the words lay half over them. Now the
// empty line itself says it (`.pe-placeholder` in the stylesheet): in a quote, after its bar.

/** What the placeholder says, read as the box is drawn: a box's words can change while it is open. */
export interface PlaceholderOptions {
  words: () => string
}

const KEY = new PluginKey('placeholder')

/** Say the placeholder again, as its words changed: a step that changes nothing else, and no undo. */
export function placeholderChanged(editor: Editor): void {
  editor.view.dispatch(editor.state.tr.setMeta(KEY, true).setMeta('addToHistory', false))
}

/**
 * The box's one line while it holds nothing, as a node and where it starts: the doc's only block,
 * or the only line inside its only block (a quote, a list's one item). None while anything is typed.
 */
function emptyLine(doc: PmNode): { node: PmNode; pos: number } | undefined {
  let node: PmNode | null = doc
  let pos = -1
  while (node && !node.isTextblock) {
    if (node.childCount !== 1) return undefined
    pos += 1
    node = node.firstChild
  }
  return node && node.content.size === 0 ? { node, pos } : undefined
}

export const Placeholder = Extension.create<PlaceholderOptions>({
  name: 'placeholder',
  addOptions() {
    return { words: () => '' }
  },
  addProseMirrorPlugins() {
    const words = this.options.words
    return [
      new Plugin({
        key: KEY,
        props: {
          decorations: state => {
            const line = emptyLine(state.doc)
            if (!line) return DecorationSet.empty
            return DecorationSet.create(state.doc, [Decoration.node(line.pos, line.pos + line.node.nodeSize, { class: 'pe-placeholder', 'data-placeholder': words() })])
          },
        },
      }),
    ]
  },
})
