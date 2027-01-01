import { Extension, markInputRule } from '@tiptap/core'
import Text from '@tiptap/extension-text'
import HardBreak from '@tiptap/extension-hard-break'

// The box's words go out as they were typed. tiptap-markdown escapes the text it writes, so a typed
// `~/a`, `GIT_AUTHOR_*` or `<div>` came out as `\~/a`, `GIT\_AUTHOR\_\*` or `&lt;div&gt;`, and it
// ends a Shift+Enter line with a backslash: those went to the agent and showed in the chat. What
// the box marks as markdown (a list, a heading, bold) is written as markdown still; the words in it
// are the person's own.

interface Writer {
  text: (text: string, escape?: boolean) => void
  write: (text?: string) => void
}

interface Inline {
  type: unknown
  text: string
}

/** What of markdown-it a text pasted or loaded into the box is read with: its images' rendering. */
interface MarkdownReader {
  renderer: { rules: Record<string, ((tokens: ImageToken[], at: number) => string) | undefined> }
  utils: { escapeHtml: (text: string) => string }
}

interface ImageToken {
  content: string
  attrGet: (name: string) => string | null
}

/**
 * The words, unescaped. An image in a text pasted or loaded into the box (`![logo](logo.svg)`) is
 * its words too: the box draws no images, and read as markdown it was dropped, with the person's words.
 */
export const TypedText = Text.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: Writer, node: Inline) {
          state.text(node.text, false)
        },
        parse: {
          setup(md: MarkdownReader) {
            md.renderer.rules['image'] = (tokens, at) => {
              const image = tokens[at]!
              const title = image.attrGet('title')
              return md.utils.escapeHtml(`![${image.content}](${image.attrGet('src') ?? ''}${title ? ` "${title}"` : ''})`)
            }
          },
        },
      },
    }
  },
})

/**
 * `**bold**` and `*italics*` as they are typed. The editor's own rules also took what is neither: `__init__.py` went to
 * the agent as `**init**.py`, and `2 * 3 * 4` as `2 *3* 4`.
 */
export const Stars = Extension.create({
  name: 'stars',
  addInputRules() {
    const { bold, italic } = this.editor.schema.marks
    return [markInputRule({ find: /(?:^|\s)(\*\*(?![\s*])([^*]+)(?<!\s)\*\*)$/, type: bold! }), markInputRule({ find: /(?:^|\s)(\*(?![\s*])([^*]+)(?<!\s)\*)$/, type: italic! })]
  },
})

/** A line broken with Shift+Enter, as a newline (the box reads one back as a break: `breaks: true`). A break with no words after it is dropped. */
export const TypedBreak = HardBreak.extend({
  addStorage() {
    return {
      markdown: {
        serialize(state: Writer, node: Inline, parent: { childCount: number; child: (at: number) => Inline }, index: number) {
          for (let at = index + 1; at < parent.childCount; at++) {
            if (parent.child(at).type !== node.type) return void state.write('\n')
          }
        },
        parse: {},
      },
    }
  },
})
