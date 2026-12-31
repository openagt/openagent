import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { isMobileScreen, pressed, ScrollArea, useProjectLabel, type ProjectSummary } from '@openagt/ui/module'
import { keysUntaken } from '@openagt/ui/module/sessions'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from 'tiptap-markdown'
import { createDocument, type Editor, type JSONContent, type Range } from '@tiptap/core'
import { Slice, type Node } from '@tiptap/pm/model'
import { Selection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { bestFirst } from './prompt-editor/best-first.js'
import { Token, type TokenSpec } from './prompt-editor/tokens.js'
import { Stars, TypedBreak, TypedText } from './prompt-editor/as-typed.js'
import { LeaveQuote } from './prompt-editor/leave-quote.js'
import { Lists } from './prompt-editor/lists.js'
import { Placeholder, placeholderChanged } from './prompt-editor/placeholder.js'
import { makeTrigger } from './prompt-editor/suggestion.js'
import type { SuggestionItem } from './prompt-editor/SuggestionList.js'
// The same entry the Commands button renders: the `/` menu is the other face of that one list,
// so it reads the shape rather than restating it structurally.
import type { MenuEntry } from '../lib/use-menu-entries.js'

// The rich prompt editor (#470): a Tiptap surface that replaces the plain textarea. `/` opens
// the project's commands and the saved prompts, `@` the registered projects, `#` the project's
// files. A project or a file is inserted as a chip that serializes back to plain text, so the
// prompt over the wire is what it reads as, and it also adds the project's path or the file to
// the Context (#439/#504); deleting the chip takes it out again. Markdown is live (StarterKit shortcuts) and
// round-trips via tiptap-markdown. Text flows out via onChange, and the handle only clears (handing
// back what it held), restores that, focuses, loads and appends.

/** What a box held, chips and all, as `clear` hands it back for `restore`. */
export type PromptDraft = JSONContent

export interface PromptEditorHandle {
  /** Empty the box, its chips' Context going with them as at any deletion. Returns what it held, for `restore`. */
  clear: () => PromptDraft
  /** Put back a draft `clear` returned, after what is typed: its chips are chips again. The Context they added is the caller's to give back. */
  restore: (draft: PromptDraft) => void
  focus: () => void
  /** Load a text (a command, a saved prompt) into the editor, with the caret unless `focus` is false. Returns whether it replaced a draft. */
  loadTemplate: (text: string, focus?: boolean) => boolean
  /** Add a text after the draft's last line, as lines of its own: the caret, the chips and the scroll stay as they are, and one undo takes it out. */
  append: (text: string) => void
  /** Type `#` or `/` at the caret, after a space where a word ends there, as a person would: its menu opens. */
  type: (trigger: '#' | '/') => void
}

interface PromptEditorProps {
  onChange: (markdown: string) => void
  /** Enter, and Cmd/Ctrl+Enter with `later` set (Claude Code's "queue for later"); Shift+Enter stays a line break (#1510), or a list's next item (#3162). */
  onSubmit: (later?: boolean) => void
  /** A command or a saved prompt picked from the `/` menu. `replaced` says whether a typed draft
   *  was overwritten — undo brings it back, and the form's note says so. */
  onLoaded?: (label: string, replaced: boolean) => void
  /** A project referenced via `@`, so the form can add its path to the Context. */
  onMentionProject?: (path: string) => void
  /** A file referenced via `#`, so the form can add its repo-relative path to the Context. */
  onMentionFile?: (relPath: string) => void
  /** An `@`/`#` chip left the editor (deleted, or replaced by a loaded text): undo the Context
   *  entry it added, so the prompt and the Context cannot diverge (#948). */
  onMentionRemoved?: (path: string) => void
  projects: ProjectSummary[]
  /** The current project's files, repo-relative, for the `#` picker (#504). */
  files?: string[]
  /** What the `/` menu offers, each loaded verbatim: the project's commands, for the person to add an argument or send, and the saved prompts (#626, #722, #1025, #2394). */
  entries?: readonly MenuEntry[]
  /** Open the panel that saves what the box holds, from the `/` menu's "Save prompt…" (#722). Omit
   *  where there is no panel, which also drops the item. */
  onSavePrompt?: () => void
  disabled?: boolean
  placeholder?: string
  /** What a screen reader calls the box: the launcher's takes a prompt, a session's a message. */
  label?: string
  /**
   * Text to open with, applied once as soon as the editor exists (#1066/#1139).
   *
   * A prop rather than a mount-time `loadTemplate` call, because `immediatelyRender: false` leaves
   * `editor` null on the first render: the handle's loadTemplate returns false and does nothing,
   * so a caller that had already taken its one-shot draft lost it silently. Seeding through a prop
   * lets the editor apply it when it is ready instead of the caller guessing when that is.
   */
  initialText?: string | undefined
  /** Whether `initialText` takes the caret as it is applied: it does unless told not to. */
  initialFocus?: boolean
  /** A draft `initialText` is loaded over: one undo brings it back. */
  replacedText?: string | undefined
  /** Take the caret as soon as the editor exists. */
  autoFocus?: boolean
  /** The messages sent before from this box, oldest first: ↑ in the empty box brings back the newest, ↑ again the one before, ↓ the next, then the empty box (#2503). */
  sent?: readonly string[]
}

/** Whether the caret, with nothing selected, is on the box's first line (`up`) or its last (`down`): where ↑ or ↓ has no line left to move to. */
function onEdgeLine(view: EditorView, edge: 'up' | 'down'): boolean {
  // The caret as the page has it: the editor reads a move of the browser's own a moment after it, and ↑ pressed again
  // within that moment would be measured from where the caret was.
  ;(view as unknown as { domObserver?: { flush(): void } }).domObserver?.flush()
  const { $from, empty } = view.state.selection
  if (!empty || $from.index(0) !== (edge === 'up' ? 0 : view.state.doc.childCount - 1)) return false
  try {
    return view.endOfTextblock(edge)
  } catch {
    // No layout to measure (a page drawn without one): the block is its one line.
    return true
  }
}

/**
 * Give a box that just opened the caret, at its end, unless the keyboard was taken meanwhile. Asked again in the very frame
 * the caret moves in: the editor's own `focus` moves it a frame after it is told to, and a dialog opened in between lost it.
 */
function takeKeysUntaken(editor: Editor): void {
  if (!keysUntaken()) return
  editor.chain().setTextSelection(editor.state.doc.content.size).scrollIntoView().run()
  requestAnimationFrame(() => {
    if (!editor.isDestroyed && keysUntaken()) editor.view.focus()
  })
}

/** Insert a token chip at the suggestion range, followed by a space. */
function insertToken(editor: Editor, range: Range, spec: TokenSpec): void {
  editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent([{ type: 'token', attrs: { kind: spec.kind, label: spec.label, text: spec.text } }, { type: 'text', text: ' ' }])
    .run()
}

/**
 * A text pasted or loaded into the box, as the box holds it: read as markdown where the box writes the same text
 * back, else its lines as they are. What was read and written back otherwise went to the agent changed: a table, a
 * diff, a line's indent, `select * from a`.
 */
function asWritten(editor: Editor, text: string): Node {
  const { parser, serializer } = editor.storage.markdown
  const lines = text.replace(/\r\n?/g, '\n').trimEnd()
  const read = createDocument(parser.parse(lines), editor.schema)
  if (serializer.serialize(read) === lines) return read
  const words = lines.split('\n').flatMap((line, at) => [...(at > 0 ? [{ type: 'hardBreak' }] : []), ...(line !== '' ? [{ type: 'text', text: line }] : [])])
  return editor.schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', content: words }] })
}

/** Enter after a line of three backticks that ends a code block: the line goes, and the caret stands under the block. Any other Enter there is the editor's. */
function closeCode(editor: Editor): boolean {
  const { $from, empty } = editor.state.selection
  const fence = /(?:^|\n)```$/.exec($from.parent.textContent)
  if (!fence || !empty || $from.parentOffset !== $from.parent.content.size) return false
  return editor.chain().deleteRange({ from: $from.pos - fence[0].length, to: $from.pos }).exitCode().run()
}

/** Where a loaded text leaves the caret: at its start, at its end, or not taken at all. */
type Caret = 'start' | 'end' | false

/**
 * Replace the editor content with a text. Takes the live editor instance (not a captured one),
 * so it works from the `/` menu — whose closures are built once on first render, when the
 * useEditor result is still null.
 */
function applyTemplate(editor: Editor, text: string, caret: Caret = 'end'): void {
  editor.commands.setContent(asWritten(editor, text).toJSON())
  // Reading the text drops a trailing space; a command loads as `/<name> ` so the
  // cursor waits after the space, where the `/` menu no longer matches and stays closed.
  if (/\s$/.test(text)) editor.commands.insertContentAt(Selection.atEnd(editor.state.doc).from, { type: 'text', text: ' ' })
  if (caret) editor.commands.focus(caret)
}

/** The `/` menu's item that opens the panel saving what the box holds. */
const SAVE_PROMPT = 'save-prompt'

/** An entry's item in the `/` menu: the option that offers it, and its id there. */
function itemId(entry: MenuEntry): string {
  return `${entry.from}:${entry.id}`
}

export const PromptEditor = forwardRef<PromptEditorHandle, PromptEditorProps>(function PromptEditor(
  { onChange, onSubmit, onLoaded, onMentionProject, onMentionFile, onMentionRemoved, projects, files = [], entries = [], onSavePrompt, disabled = false, placeholder = 'Describe what to do…', label = 'Prompt', initialText, initialFocus = true, replacedText, autoFocus = false, sent = [] },
  ref,
) {
  // Refs so the once-built suggestion closures always see the latest props/editor.
  const projectsRef = useRef(projects)
  const labelOf = useProjectLabel()
  const labelOfRef = useRef(labelOf)
  const filesRef = useRef(files)
  const entriesRef = useRef(entries)
  const onSavePromptRef = useRef(onSavePrompt)
  const onLoadedRef = useRef(onLoaded)
  const onMentionProjectRef = useRef(onMentionProject)
  const onMentionFileRef = useRef(onMentionFile)
  const onMentionRemovedRef = useRef(onMentionRemoved)
  const onChangeRef = useRef(onChange)
  const onSubmitRef = useRef(onSubmit)
  const sentRef = useRef(sent)
  const placeholderRef = useRef(placeholder)
  useEffect(() => {
    projectsRef.current = projects
    labelOfRef.current = labelOf
    filesRef.current = files
    entriesRef.current = entries
    onSavePromptRef.current = onSavePrompt
    onLoadedRef.current = onLoaded
    onMentionProjectRef.current = onMentionProject
    onMentionFileRef.current = onMentionFile
    onMentionRemovedRef.current = onMentionRemoved
    onChangeRef.current = onChange
    onSubmitRef.current = onSubmit
    sentRef.current = sent
    placeholderRef.current = placeholder
  })

  // The `@`/`#` chips currently in the doc, as their serialized texts. Deleting a chip must also
  // undo the Context entry it added (#948): the chip was the only visible sign of it, so a
  // chipless prompt silently carrying it was a lie. Compared on every doc change; additions are
  // the pickers' own callbacks.
  const mentionsRef = useRef<Set<string>>(new Set())
  const syncMentions = (ed: Editor): void => {
    const now = new Set<string>()
    ed.state.doc.descendants(node => {
      if (node.type.name === 'token' && (node.attrs.kind === 'project' || node.attrs.kind === 'file')) now.add(String(node.attrs.text))
      return true
    })
    for (const gone of mentionsRef.current) {
      if (now.has(gone)) continue
      if (gone.startsWith('#')) {
        onMentionRemovedRef.current?.(gone.slice(1))
      } else if (gone.startsWith('@')) {
        // A project chip carries its name; the Context holds its path.
        const project = projectsRef.current.find(p => labelOfRef.current(p.id, p.name) === gone.slice(1))
        if (project) onMentionRemovedRef.current?.(project.path)
      }
    }
    mentionsRef.current = now
  }

  // Load a template into the live editor and sync the derived state (the empty flag + the
  // markdown out). Takes the editor as an argument so the `/` menu — whose closures are built
  // once, before useEditor resolves — can call it too, not only the imperative handle.
  // Replacing a typed draft loads without a blocking confirm (#948): the replacement is one
  // undo step (history groups the draft separately after its ~500ms window), and the caller
  // gets `replaced` back so its note can say "undo brings it back".
  const loadTemplateInto = (ed: Editor, text: string, caret: Caret = 'end'): boolean => {
    const replaced = !ed.isEmpty
    applyTemplate(ed, text, caret)
    // setContent emits no update, so the chips are reconciled here too.
    syncMentions(ed)
    onChangeRef.current(ed.storage.markdown.getMarkdown())
    return replaced
  }

  // The editor, for the key handler, whose closure is built before useEditor answers.
  const liveEditor = useRef<Editor | null>(null)
  const shiftHeld = useRef(false)
  // The sent message ↑ or ↓ brought back, by its place among them, and the box as it showed it: an edit makes it a draft, which the keys leave alone.
  const recalled = useRef<{ at: number; shows: string } | null>(null)
  const emptyBox = (ed: Editor): void => {
    ed.commands.clearContent()
    syncMentions(ed)
    onChangeRef.current('')
  }
  // ↑ (`step` -1) and ↓ (+1) through the sent messages, as Claude Code's box and T3 Code's take them: only from an empty box,
  // or one still showing a message they brought back, the caret on its first line for ↑ and its last for ↓; never over a draft.
  // ↑ leaves the caret at the start of the message it brings back and ↓ at its end, as a shell's history does, so each
  // further press in the same direction goes straight on to the next message, however many lines this one has.
  const recall = (view: EditorView, step: -1 | 1): boolean => {
    const ed = liveEditor.current
    const sentNow = sentRef.current
    if (!ed || sentNow.length === 0) return false
    if (recalled.current && recalled.current.shows !== ed.storage.markdown.getMarkdown()) recalled.current = null
    const at = recalled.current?.at
    if (at === undefined) {
      if (step > 0 || !ed.isEmpty) return false
      loadTemplateInto(ed, sentNow[sentNow.length - 1]!, 'start')
      recalled.current = { at: sentNow.length - 1, shows: ed.storage.markdown.getMarkdown() }
      return true
    }
    if (!onEdgeLine(view, step < 0 ? 'up' : 'down')) return false
    const next = at + step
    if (next < 0) return false
    if (next >= sentNow.length) {
      recalled.current = null
      emptyBox(ed)
      return true
    }
    loadTemplateInto(ed, sentNow[next]!, step < 0 ? 'start' : 'end')
    recalled.current = { at: next, shows: ed.storage.markdown.getMarkdown() }
    return true
  }

  const editor = useEditor({
    immediatelyRender: false,
    onCreate: ({ editor: created }) => {
      liveEditor.current = created
      // Its editor, and the code of its page, come after the page: a control that took the keyboard
      // meanwhile keeps it, such as the question a session's page opens on, which the keys answer.
      if (autoFocus) takeKeysUntaken(created)
    },
    // All but the ones of bold and italics, which `Stars` has, and none on what is pasted: it is read whole (`asWritten`).
    enableInputRules: ['blockquote', 'bulletList', 'code', 'codeBlock', 'heading', 'horizontalRule', 'lists', 'orderedList', 'stars', 'strike'],
    enablePasteRules: false,
    extensions: [
      // The words and the line breaks go out as typed, never escaped (as-typed.ts).
      StarterKit.configure({ text: false, hardBreak: false }),
      TypedText,
      TypedBreak,
      Stars,
      // Backspace on a quote's empty last line takes it out of the quote (#2538).
      LeaveQuote,
      // Shift+Enter in a list starts its next item (#3162).
      Lists,
      // The placeholder, on the empty line: in a quote, after its bar.
      Placeholder.configure({ words: () => placeholderRef.current }),
      // breaks:true keeps a single newline as a hard break, so a saved prompt's line-per-line
      // block survives the markdown round-trip instead of collapsing into one paragraph.
      Markdown.configure({ html: false, linkify: false, breaks: true }),
      Token,
      // `/` — the project's commands, then the saved prompts.
      makeTrigger({
        char: '/',
        key: 'slash',
        items: query => {
          const q = query.toLowerCase()
          // A command typed in full: nothing is left to pick, so the menu closes.
          if (entriesRef.current.some(entry => entry.label === `/${q}`)) return []
          // The commands, then the saved prompts (#626, #1025), each of these hinted with whose it is.
          const found = bestFirst(entriesRef.current, q, entry => entry.label.replace(/^\//, ''))
          const itemOf = (entry: MenuEntry): SuggestionItem => ({ id: itemId(entry), label: entry.label, ...(entry.description ? { title: entry.description } : {}), ...(entry.group !== undefined ? { hint: entry.group, group: 'Saved prompts' } : { group: 'Commands' }) })
          const items = [...found.filter(entry => entry.group === undefined), ...found.filter(entry => entry.group !== undefined)].map(itemOf)
          // "Save prompt…" to capture the current prompt (#722), only where the panel that saves it exists.
          const saveItem: SuggestionItem[] =
            onSavePromptRef.current && 'save prompt'.includes(q)
              ? [{ id: SAVE_PROMPT, label: 'Save prompt…', hint: 'save the current prompt', group: 'Saved prompts' }]
              : []
          return [...items, ...saveItem]
        },
        onSelect: (item, { editor: ed, range }) => {
          if (item.id === SAVE_PROMPT) {
            // Drop the `/query` trigger so the panel captures the real prompt, not the slash.
            ed.chain().focus().deleteRange(range).run()
            onSavePromptRef.current?.()
            return
          }
          const picked = entriesRef.current.find(entry => itemId(entry) === item.id)
          if (!picked) return
          // Drop the `/query` trigger first so it does not count as a replaced draft.
          ed.chain().focus().deleteRange(range).run()
          const replaced = loadTemplateInto(ed, picked.text)
          onLoadedRef.current?.(picked.label, replaced)
        },
      }),
      // `@` — references: the registered projects, each by the name the dashboard shows, which no two share.
      makeTrigger({
        char: '@',
        afterBracket: true,
        key: 'at',
        emptyNote: 'No projects to reference yet.',
        items: query =>
          bestFirst(projectsRef.current.map(p => ({ id: p.id, name: labelOfRef.current(p.id, p.name) })), query, p => p.name)
            .slice(0, 8)
            .map(p => ({ id: `project:${p.id}`, label: `@${p.name}`, hint: 'project', group: 'Projects' })),
        onSelect: (item, { editor: ed, range }) => {
          const project = projectsRef.current.find(p => `project:${p.id}` === item.id)
          if (project) {
            const mention = `@${labelOfRef.current(project.id, project.name)}`
            insertToken(ed, range, { kind: 'project', label: mention, text: mention })
            onMentionProjectRef.current?.(project.path)
          }
        },
      }),
      // `#` — files: the finer-grained sibling of `@` (#504). Type to filter the project's
      // files (git ls-files); picking one writes its path into the prompt and adds it to the Context.
      makeTrigger({
        char: '#',
        afterBracket: true,
        key: 'hash',
        emptyNote: 'No files indexed here yet.',
        items: query =>
          bestFirst(filesRef.current, query, f => f, { shorterFirst: true })
            .slice(0, 8)
            .map(f => ({ id: `file:${f}`, label: `#${f}`, path: f, hint: 'file', group: 'Files' })),
        onSelect: (item, { editor: ed, range }) => {
          const rel = item.id.slice('file:'.length)
          insertToken(ed, range, { kind: 'file', label: `#${rel}`, text: `#${rel}` })
          onMentionFileRef.current?.(rel)
        },
      }),
    ],
    editorProps: {
      // The bare contenteditable needs its textbox semantics spelled out (#948): without them a
      // screen reader gets an unlabeled editable region, and the placeholder drawn on the empty line is decorative.
      attributes: {
        class: 'pe-prose focus:outline-none',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        'aria-placeholder': placeholder,
      },
      clipboardTextParser: text => Slice.maxOpen(asWritten(liveEditor.current!, text).content),
      // Copied out of the box, a list keeps its marks; words of one line are the words.
      clipboardTextSerializer: (slice, { state: { selection } }) => (selection.$from.sameParent(selection.$to) ? '' : liveEditor.current!.storage.markdown.serializer.serialize(slice.content)),
      handleDOMEvents: {
        keydown: (_view, event) => void (shiftHeld.current = event.shiftKey),
        // Cells of a spreadsheet and lines of a code editor are their text: read as HTML, the cells ran together and each line was a paragraph.
        paste: (view, event) => {
          const html = event.clipboardData?.getData('text/html') ?? ''
          const text = event.clipboardData?.getData('text/plain') ?? ''
          if (text === '' || html.includes('data-pm-slice') || !/<table\b|white-space:\s*pre(?!-)/i.test(html)) return false
          event.preventDefault()
          return view.pasteText(text, event)
        },
      },
      handleKeyDown: (view, event) => {
        // On an iPhone, an iPad and Android the editor hands Enter over a moment later, as an event of its own, a new one
        // for each that takes it, which does not say whether Shift was held.
        if (!((event as Event) instanceof KeyboardEvent)) {
          if (event.key === 'Enter' && shiftHeld.current) return liveEditor.current?.commands.keyboardShortcut('Shift-Enter') ?? false
          Object.assign(event, { shiftKey: false })
        }
        // ↑ and ↓ bring back the messages sent before; an open `/`, `@` or `#` menu keeps them for its own list.
        const step = pressed(event, 'earlierMessage') ? -1 : pressed(event, 'laterMessage') ? 1 : 0
        if (step !== 0 && view.dom.getAttribute('aria-expanded') !== 'true' && recall(view, step)) {
          event.preventDefault()
          return true
        }
        if (pressed(event, 'sendLater')) {
          event.preventDefault()
          onSubmitRef.current(true)
          return true
        }
        // Enter sends, Shift+Enter breaks the line (#1510) — Claude Code web's bindings. This
        // direct prop outranks the plugins' handlers, so it must step aside where Enter already
        // means something: picking from an open suggestion menu (aria-expanded mirrors its
        // visibility), typing a newline in a code block, or confirming an IME composition.
        if (pressed(event, 'send')) {
          if (view.dom.getAttribute('aria-expanded') === 'true') return false
          if (view.state.selection.$from.parent.type.name === 'codeBlock') return liveEditor.current !== null && closeCode(liveEditor.current)
          event.preventDefault()
          // A phone's keyboard has no Shift+Enter: its Enter starts the new line, and the button beside the text sends.
          if (isMobileScreen() && matchMedia('(pointer: coarse)').matches) return liveEditor.current?.commands.keyboardShortcut('Shift-Enter') ?? false
          onSubmitRef.current()
          return true
        }
        return false
      },
    },
    onUpdate: ({ editor: ed }) => {
      syncMentions(ed)
      onChangeRef.current(ed.storage.markdown.getMarkdown())
    },
  })

  useImperativeHandle(ref, () => ({
    clear: () => {
      const draft = editor?.getJSON() ?? {}
      recalled.current = null
      if (editor) emptyBox(editor)
      else onChangeRef.current('')
      return draft
    },
    restore: draft => {
      if (!editor) return
      // Over the empty paragraph of an empty box, else after the draft's last line, the caret left where it is.
      const end = editor.state.doc.content.size
      editor.commands.insertContentAt(editor.isEmpty ? { from: 0, to: end } : end, draft.content ?? [], { updateSelection: false })
    },
    focus: () => editor?.commands.focus('end'),
    loadTemplate: (text: string, focus = true) => (editor ? loadTemplateInto(editor, text, focus && 'end') : false),
    type: trigger => {
      if (!editor) return
      const before = editor.state.selection.$from.nodeBefore?.text ?? ''
      // As text, not markdown: a `#` parsed would make the line a heading.
      editor.chain().focus().insertContent({ type: 'text', text: before !== '' && !/\s$/.test(before) ? ` ${trigger}` : trigger }).run()
    },
    append: (text: string) => {
      if (!editor || text === '') return
      if (editor.isEmpty) return void loadTemplateInto(editor, text, false)
      // Parsed as blocks, as a loaded text is: the insert command's own inline parse leaves `<` as `&lt;` in plain words.
      editor.commands.insertContentAt(editor.state.doc.content.size, asWritten(editor, text).content, { updateSelection: false })
    },
  }))

  // Switched off while a start is asked for, and on again after. That is no edit, so no change is
  // told: a form that drops its error at the next edit would drop the refusal the moment it landed.
  useEffect(() => {
    editor?.setEditable(!disabled, false)
  }, [editor, disabled])

  // Seed {@link PromptEditorProps.initialText} the moment the editor exists, and only ever once:
  // it is an opening draft, not a controlled value, so re-applying it would overwrite whatever the
  // user has typed since. The ref (not state) because seeding must not itself cause a render.
  const seeded = useRef(false)
  useEffect(() => {
    if (!editor || seeded.current || !initialText) return
    seeded.current = true
    // The draft beneath is no step of its own, so the undo of the load ends on it, not on an empty box.
    if (replacedText) editor.chain().setMeta('addToHistory', false).setContent(asWritten(editor, replacedText).toJSON()).run()
    loadTemplateInto(editor, initialText, false)
    if (initialFocus) takeKeysUntaken(editor)
  }, [editor, initialText])

  // The placeholder says new words where the box is given them (a session's box says another once it waits on an answer).
  useEffect(() => {
    if (editor) placeholderChanged(editor)
  }, [editor, placeholder])

  // The composer's box is one line tall when empty, as tall as the submit beside it: the placeholder
  // is drawn on the empty line itself (`.pe-placeholder`), where the first typed character will be,
  // one line too: on a phone a long one is cut short, where a second line would hang out of the box.
  return (
    <div className="relative">
      {/* The scroll rides a ScrollArea (#1046) so a long prompt shows our thin overlay bar, not the
          OS one. The resting height is deliberately short (#756): the editor grows with its content
          up to max-h, so the tall empty box no longer reserves room for text nobody has typed.
          The border lives on the surrounding composer box (#721) so the editor and its controls
          read as one surface. */}
      <ScrollArea
        // The height cap goes on the viewport (the scroller), not the Root — a Root max-h cannot be
        // resolved by the viewport's height, so the editor would grow instead of scrolling.
        viewportClassName="max-h-64 min-h-9"
      >
        <EditorContent editor={editor} className="w-full bg-transparent not-pointer-coarse:text-sm pointer-coarse:text-base px-2 py-2" />
      </ScrollArea>
    </div>
  )
})
