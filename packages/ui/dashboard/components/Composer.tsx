import { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, FileText, ListEnd, Loader2, X } from 'lucide-react'
import type { ProjectSummary } from '../../src/index.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { useActiveProjectId } from '../lib/preferences.js'
import { useLoaded } from '../lib/use-async.js'
import { useProjectLabel } from '../lib/project-labels.js'
import { Button } from './ui/button.js'
import { cn } from '../lib/utils.js'
import { onProjects } from '../rpc/projects.js'
import { PromptEditor, type PromptDraft, type PromptEditorHandle } from './PromptEditor.js'
import { CommandsMenu } from './CommandsMenu.js'
import { ModuleSlot } from './ModulePageView.js'
import { useMenuEntries } from '../lib/use-menu-entries.js'
import { IN_BOX } from '../lib/in-box.js'
import { shortcut, typedInto, useModHeld } from '../lib/shortcut.js'
import type { SessionSetup } from './SessionSetup.js'
import type { ControlBox } from './Places.js'
import { BoxMenu } from './BoxMenu.js'
import { RunOnMenu } from './RunOnMenu.js'
import { selectHost, useRunHosts, useSelectedHost } from '../lib/run-hosts.js'
import { keepDraft, keptDraft, onKeptDraft, takePendingDraft } from '../lib/draft-handoff.js'
import { DaemonDown } from '../lib/use-daemon-health.js'
import { useIsMobile } from '../lib/use-mobile.js'
import { Tooltip, TooltipTrigger, TooltipContent, TooltipsPastBox } from './ui/tooltip.js'
import { rowClass, rowLeftClass } from './ui/row-item.js'
import { Skeleton } from './ui/skeleton.js'
import { Slot } from './ui/slot.js'
import { ImageTiles } from './ImageTiles.js'
import { attachmentNames, attachmentsHold, droppedFiles, useBoxAttachments, useFileStore, useImageStore } from '../lib/box-attachments.js'

/**
 * The message box, as Claude Code's (DECISIONS.md, his pick): a thin edge and a wide soft shadow
 * (`--box-edge`, `--box-shadow`, tailwind.css), holding only the +, the text and the send. Where the agent starts is a row above it, how it runs a
 * row under it. No ring and no colour (his pick, over a 2 wide edge in the focus colour and over
 * shadcn's ring). With the keyboard in it, or in the menu its + opened, it is raised over a tray
 * (`TRAY`, D5, @brillout's pick on #2881 over the shadow alone, which was too subtle): its shadow
 * closer and deeper, on dark its edge a step brighter; the +'s own ring stands alone. The button under
 * it stands on the tray with it (`LIT_WITH_BOX`, BoxMenu.tsx).
 */
const BOX =
  '[view-transition-name:composer] relative flex flex-col rounded-box border border-(--box-edge) bg-card shadow-(--box-shadow) transition-[border-color,box-shadow] duration-180 focus-within:border-(--box-edge-lit) focus-within:shadow-(--box-shadow-lit) has-[[aria-expanded=true]]:border-(--box-edge-lit) has-[[aria-expanded=true]]:shadow-(--box-shadow-lit)'

/**
 * The tray the box is raised over while it is lit (#2881): a faint grey sunk by an inner shadow,
 * behind the box and the row under it, so the two read as one card. It is drawn 8 outside them, its
 * corner the box's own plus those 8, so nothing moves when it shows; the box and the row are
 * positioned, so they stand over it.
 */
const TRAY =
  'relative before:pointer-events-none before:absolute before:-inset-x-2 before:-top-2 before:-bottom-1.5 before:rounded-[calc(var(--radius-box)+--spacing(2))] before:transition-[background-color,box-shadow] before:duration-180 has-[[data-slot=message-box]:focus-within]:before:bg-(--box-tray) has-[[data-slot=message-box]:focus-within]:before:shadow-(--box-tray-shadow) has-[[data-slot=message-box]_[aria-expanded=true]]:before:bg-(--box-tray) has-[[data-slot=message-box]_[aria-expanded=true]]:before:shadow-(--box-tray-shadow)'

/** A box whose caller adds no line of its own to the menu. */
const NO_SETUP: SessionSetup = { lines: null, said: '' }

/**
 * The box while the page it stands on is read: a {@link Slot}'s shape at the three bands' heights,
 * the box's corner on the middle one, and nothing in them, so the box takes its place without
 * moving anything.
 */
export function ComposerShape() {
  return (
    <Slot of={{ value: null, state: 'unknown' }} shape={<div><div className="mb-1 h-8" /><Skeleton className="h-11 rounded-box" /><div className="mt-1 h-8" /></div>}>
      {() => null}
    </Slot>
  )
}

/** What a box held, its text with its chips and its images and files, as `clear` hands it back for `restore`. */
export interface ComposerDraft {
  text: PromptDraft | undefined
  /** Its images and files, by the names the dashboard kept them under (`attachments.ts`). */
  attachments: string[]
}

export interface ComposerHandle {
  /** Empty the box. Returns what it held, chips and images and files and all, for `restore`. */
  clear: () => ComposerDraft
  /** Put back a draft `clear` returned, after what is typed there, the caret left where it is; its images and files before those added since. */
  restore: (draft: ComposerDraft) => void
  focus: () => void
  /** Put `text` in the box to edit, after what is typed there, and focus it. */
  edit: (text: string) => void
  /** Put `text` in the box after what is typed there, the caret left where it is. */
  append: (text: string) => void
}

/**
 * Where a page lays the box's notes, over itself above the box, when the box cannot: a session's
 * box is in a bar that scrolls inside itself, which would cut them (ChatPane). Elsewhere they lie
 * right above the box.
 */
export const BoxNotes = createContext<HTMLElement | null>(null)

// The shared agent composer (#721), laid out as Claude Code's: a box one line tall when empty that
// holds the commands menu (+), the text (the Tiptap editor, `/` `@` `#` triggers) and the submit at
// its right; under it one button (BoxMenu.tsx, his pick A, 2026-11-27) saying the project, the
// model and its effort, which opens the one menu of everything the session starts with; inside a
// session, at that row's right, its pull requests or the step that waits, whose card opens on the box.
// Factored out of the launcher (StartAgentForm) so the run-view chat (AgentComposer) gets the
// same surface, wired to the same data (files, commands, saved prompts, prefs). The caller owns
// what happens on submit: the launcher starts a run, the chat says the text to the run. The `@`
// picker's project list and the `/` list's commands are Composer's own concern, so it loads
// them here (#743) rather than making every host pass the same lists down.
export const Composer = forwardRef<ComposerHandle, {
  /** The current project's files for the `#` picker (#504). */
  files: string[]
  /** Add a path to the Context (from an `@`/`#` mention). Omit where nothing keeps a Context. */
  addContext?: ((path: string) => void) | undefined
  /** Drop a path from the Context when its `@`/`#` chip leaves the editor (#948). */
  removeContext?: ((path: string) => void) | undefined
  /** The caller's lines of the menu under the box, in its "This session" after the modules': the Auto level. */
  setup?: SessionSetup | undefined
  /**
   * The box the modules' controls are drawn for (`composer.control`): the launcher's picks, or the
   * session's, every one in the menu the button under the box opens.
   */
  controlBox?: ControlBox | undefined
  /** The files of the project that go with the message (its Context), as chips in the box, above its text: a `#` or the Files pane adds one. */
  attached?: readonly string[] | undefined
  /** Take a file off the message, by its chip's ×. */
  onDetach?: ((path: string) => void) | undefined
  /** Inside a session: how full its context is, at the right of the row under the box, after the controls there. */
  sessionContext?: ReactNode
  /** Run the composed text, empty for images or files alone; `later` when it was sent with Cmd/Ctrl+Enter, which a working agent reads after its turn; `attachments`, the names of the images and files it goes with (`attachments.ts`). */
  onSubmit: (text: string, sent: { later: boolean; attachments: string[] }) => void | Promise<void>
  /** Mirror the live prompt out, so the launcher can drive its note. */
  onPromptChange?: ((prompt: string) => void) | undefined
  /** A command or a saved prompt was loaded (so the launcher can flag it in its note);
   *  `replaced` says a typed draft was overwritten (undo brings it back). */
  onLoaded?: ((label: string, replaced: boolean) => void) | undefined
  busy: boolean
  submitLabel: string
  submitBusyLabel: string
  /** Offered while a working agent's box has something to send: a second press beside the send, named this, which sends with `later`, read after the
   *  agent's turn, as Cmd/Ctrl+Enter does. Absent, no such press: the launcher, an ended session. */
  queueLabel?: string | undefined
  placeholder?: string | undefined
  /** Inside a session: the "Runs on" line is the launcher's, since a session already runs where it
   *  was started. */
  inAgent?: boolean | undefined
  /** Inside a session that runs somewhere else than this computer: where, in words, after the button under the box. */
  ranOn?: ReactNode
  /** Inside a session: what stands at the right of the row under the box, before how full its context is: its pull requests, or the step that waits (`NextStep.tsx`). */
  rowEnd?: ReactNode
  /** What lies on the box, at its right edge, while it is open: the card of the session's next step. */
  onBox?: ReactNode
  /** What stands right on the box: the messages queued for after the turn (`QueuedBar.tsx`). */
  overBox?: ReactNode
  /** Occupies the submit slot while the box is empty (#1455): the session page's Stop while the
   *  run is live, its Resume once stopped — so Start/Stop/Resume and the send ↑ are one slot,
   *  like Claude Code's composer. Typing swaps it for the arrow (a live send still queues), and
   *  without one the slot keeps its collapse-when-empty behavior for the launcher. */
  idleControl?: ReactNode
  /**
   * The notes go under the box's row, in the page's flow, where the page has something of its own right above the box (the
   * Overview: a card, or Customize): above, a note would be drawn across them, and laid over what follows the box, it would
   * hide that (the heading and first row of "Waiting on human"). The box stays where it is; what follows it moves down.
   */
  notesUnder?: boolean | undefined
  /** What the caller says about the box: laid over the page above it with the box's own notes,
   *  never in its flow, so the text being typed does not move when one comes or goes. */
  notes?: ReactNode
  /** Which box this is, by project or session: what is typed in it is kept in this browser, across a navigation and a reload, until it is sent. */
  draftKey?: string | undefined
  /** The box takes the caret when it opens. */
  autoFocus?: boolean | undefined
  /** Inside a session: the messages the person sent in it, oldest first, which ↑ and ↓ bring back into the empty box. */
  sent?: readonly string[] | undefined
}>(function Composer(
  { files, addContext, removeContext, setup, controlBox, attached, onDetach, sessionContext, onSubmit, onPromptChange, onLoaded, busy, submitLabel, submitBusyLabel, queueLabel, placeholder, inAgent = false, ranOn, rowEnd, onBox, overBox, idleControl, notes, notesUnder = false, draftKey, autoFocus = false, sent },
  ref,
) {
  const [prompt, setPrompt] = useState('')
  // The panel that saves what the box holds as a prompt is open.
  const [savingPrompt, setSavingPrompt] = useState(false)
  const editorRef = useRef<PromptEditorHandle>(null)
  // The box's edge, which the tooltips of its last line's items open past.
  const surface = useRef<HTMLDivElement>(null)
  // Where the text is typed, inside the box.
  const textArea = useRef<HTMLDivElement>(null)
  // The registered projects for the `@` picker: the same list the launcher reads, the shell's own read of them.
  const projects = useLoaded<ProjectSummary[]>(onProjects, [], [], { remember: 'projects' })
  const label = useProjectLabel()

  const activeProjectId = useActiveProjectId() // the project whose commands the `/` list offers
  // The commands and the saved prompts the modules offer the box (#2394).
  const menu = useMenuEntries(activeProjectId)
  const savePrompt = menu.saver ? () => setSavingPrompt(true) : undefined
  // A session with no project runs in a folder of its own.
  const noProject = activeProjectId === SESSIONS_ID
  // The hosts beside this computer the project's modules bring, and the one picked: none for a session with no project.
  const hosts = useRunHosts(inAgent || noProject ? null : activeProjectId)
  const selectedHostId = useSelectedHost()
  // OpenAgent is not answering: nothing typed can be sent, and the box keeps it.
  const down = useContext(DaemonDown)
  // The images and files dropped, pasted or picked into the box, kept as they come by the modules that keep them, and with its draft.
  const imageStore = useImageStore()
  const fileStore = useFileStore()
  const attachments = useBoxAttachments(draftKey, { images: imageStore, files: fileStore })
  // Words about what was dropped or pasted, above the box until the next drop or send.
  const [attachNote, setAttachNote] = useState<string | null>(null)
  // Something to send: words, or an image or a file alone.
  const hasMessage = prompt.trim() !== '' || attachments.attachments.length > 0
  // What holds a send, whatever the box holds: the one list the arrow and the keyboard both read.
  // An image or a file still being kept holds it too, and one that could not be, until it is taken out.
  const attachHold = attachmentsHold(attachments.attachments)
  // A session's message goes while OpenAgent is not answering, and reaches it once it is back (`AgentComposer`): a launch waits.
  const held = busy || (down && !inAgent) || attachHold !== undefined

  useImperativeHandle(ref, () => ({
    clear: () => {
      const text = editorRef.current?.clear()
      setPrompt('')
      setAttachNote(null)
      return { text, attachments: attachments.clear() }
    },
    restore: draft => {
      if (draft.text) editorRef.current?.restore(draft.text)
      attachments.restore(draft.attachments)
    },
    focus: () => editorRef.current?.focus(),
    edit: text => {
      if (prompt.trim() !== '') editorRef.current?.append(text)
      else {
        editorRef.current?.loadTemplate(text)
        setPrompt(text)
      }
      editorRef.current?.focus()
    },
    append: text => editorRef.current?.append(text),
  }))

  // Rehydrate a draft carried in from the click that navigated here (#1139), launcher-only, else the
  // draft this box was left with before a navigation or a reload.
  //
  // Handed to the editor as `initialText` rather than pushed through the handle: the draft is taken
  // once and cleared, while `loadTemplate` silently does nothing until Tiptap has resolved
  // (`immediatelyRender: false`), so pushing it at mount dropped the draft and left an empty
  // composer. `prompt` then arrives the normal way, through the editor's own onChange.
  // On a phone a kept draft comes back without the caret, which would raise the keyboard; one a press handed over takes it.
  // A draft handed over to a box that kept one is loaded over it, as a saved prompt is: said, and one undo away.
  const [carriedDraft, setCarriedDraft] = useState<{ text: string; handedOver: boolean; over?: string } | undefined>(() => {
    const kept = draftKey !== undefined ? keptDraft(draftKey) : undefined
    return kept === undefined ? undefined : { text: kept, handedOver: false }
  })
  useEffect(() => {
    if (inAgent) return
    const carried = takePendingDraft()
    if (!carried) return
    const over = carriedDraft?.text !== carried ? carriedDraft?.text : undefined
    setCarriedDraft({ text: carried, handedOver: true, ...(over !== undefined ? { over } : {}) })
    if (over !== undefined) onLoaded?.('The prompt', true)
  }, [inAgent])
  const phone = useIsMobile()

  // The same box open in another tab keeps its draft under the same key: while this one still shows
  // what that one kept, it follows it, emptied by a send there (else a press here would send it twice)
  // and showing what is typed there. A box edited here since is left alone.
  // `keptShown` is the draft this box shows as kept (none while it shows nothing); while it takes
  // another tab's, it keeps nothing back, that tab's being kept already.
  const keptShown = useRef(carriedDraft?.text)
  const following = useRef(false)
  useEffect(() => {
    if (draftKey === undefined) return
    return onKeptDraft(draftKey, (was, now) => {
      if (keptShown.current !== was) return
      keptShown.current = now
      following.current = true
      try {
        if (now === undefined) editorRef.current?.clear()
        else editorRef.current?.loadTemplate(now, false)
      } finally {
        following.current = false
      }
    })
  }, [draftKey])

  // A synchronous latch alongside the async `busy` prop (#948): two fast ⌘↵ presses both read
  // `busy === false` (React state lags), fired two starts, and the second surfaced a spurious
  // "already active" error. The ref flips before any await.
  const submittingRef = useRef(false)
  // Which of the two presses sent what is sending, the send or Queue: that one spins, the other is only off.
  const [sendingLater, setSendingLater] = useState(false)
  const submit = (e?: FormEvent, later = false) => {
    e?.preventDefault()
    const text = prompt.trim()
    if (!hasMessage || held || submittingRef.current) return
    submittingRef.current = true
    // Where there is no Queue press, a Cmd/Ctrl+Enter spins the send.
    setSendingLater(later && queueLabel !== undefined)
    void Promise.resolve(onSubmit(text, { later, attachments: attachmentNames(attachments.attachments) })).finally(() => {
      submittingRef.current = false
    })
  }

  // The Commands button's load path (#948): through the imperative handle rather than the
  // suggestion plugin, then the same bookkeeping as the `/` menu.
  const loadFromMenu = (text: string, label: string) => {
    const replaced = editorRef.current?.loadTemplate(text) ?? false
    onLoaded?.(label, replaced)
  }

  // The files a `#` chip in the text points at: said there already, so the chips above the text are the others' (the Files pane's).
  const [inText, setInText] = useState<ReadonlySet<string>>(new Set())
  const shownAttached = attached?.filter(path => !inText.has(path))

  const onPromptEdit = (value: string) => {
    setPrompt(value)
    if (draftKey !== undefined && !following.current) keptShown.current = keepDraft(draftKey, value)
    onPromptChange?.(value)
  }

  // An image or any other file dropped or pasted anywhere on the box goes with the message, above its
  // text. A paste of words stays the editor's; the launcher's box takes none while it starts, and no
  // box takes one where no module keeps it.
  const takesFiles = (imageStore !== undefined || fileStore !== undefined) && !(busy && !inAgent)
  const addFiles = (files: File[]) => {
    const { past, refused } = attachments.add(files)
    // Refused only where no module keeps files: a box with one takes any.
    const most = [...(imageStore ? [`${imageStore.option.perMessage} images`] : []), ...(fileStore ? [`${fileStore.option.perMessage} files`] : [])].join(' and ')
    setAttachNote(refused > 0 ? 'Only images go with a message.' : past > 0 ? `${most} go with one message at most: ${past === 1 ? 'one was' : `${past} were`} left out.` : null)
    editorRef.current?.focus()
  }
  const [dragging, setDragging] = useState(false)
  const onPaste = (event: ClipboardEvent) => {
    const files = droppedFiles(event.clipboardData, { pasted: true })
    if (files.length === 0 || !takesFiles) return
    event.preventDefault()
    event.stopPropagation()
    addFiles(files)
  }
  const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
  const onDragOver = (event: DragEvent) => {
    if (!carriesFiles(event) || !takesFiles) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }
  const onDragLeave = (event: DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
  }
  const onDrop = (event: DragEvent) => {
    setDragging(false)
    if (!carriesFiles(event)) return
    // A file is never dropped into the text.
    event.preventDefault()
    event.stopPropagation()
    if (!takesFiles) return
    const files = droppedFiles(event.dataTransfer)
    if (files.length > 0) addFiles(files)
  }

  const editorEl = (
    <PromptEditor
      ref={editorRef}
      onChange={onPromptEdit}
      onSubmit={later => submit(undefined, later)}
      {...(onLoaded ? { onLoaded } : {})}
      {...(addContext ? { onMentionProject: addContext, onMentionFile: (path: string) => (setInText(was => new Set(was).add(path)), addContext(path)) } : {})}
      {...(removeContext ? { onMentionRemoved: (path: string) => (setInText(was => withOut(was, path)), removeContext(path)) } : {})}
      projects={projects}
      files={files}
      // An agent started now has none that waits to reach the branch it starts from.
      entries={menu.list.filter(entry => entry.waiting === undefined)}
      // The `/` menu's "Save prompt…" opens the panel that saves what the box holds.
      {...(savePrompt ? { onSavePrompt: savePrompt } : {})}
      // A session's box takes what is typed next while a message goes: the message has left it.
      disabled={busy && !inAgent}
      {...(placeholder ? { placeholder } : {})}
      label={inAgent ? 'Message' : 'Prompt'}
      {...(carriedDraft ? { initialText: carriedDraft.text, initialFocus: carriedDraft.handedOver || !phone, replacedText: carriedDraft.over } : {})}
      autoFocus={autoFocus}
      {...(sent ? { sent } : {})}
    />
  )

  // Commands and saved prompts get a visible surface (#948): load, save and delete in one menu,
  // instead of loading only behind typing `/`.
  // `+` is also where anything goes with the message, as Claude Code on the web's: files or photos from this
  // computer (the images and files the modules keep), and a file of the project (its `#` menu).
  const fileInput = useRef<HTMLInputElement>(null)
  const activeProject = projects.find(project => project.id === activeProjectId)
  const projectName = activeProject && label(activeProject.id, activeProject.name)
  const commandsEl = (
    <CommandsMenu
      entries={menu.list}
      busy={busy}
      onLoad={loadFromMenu}
      onNew={savePrompt}
      onDelete={entry => void menu.remove(entry)}
      onAddFiles={takesFiles ? () => fileInput.current?.click() : undefined}
      onAddFile={addContext && files.length > 0 ? { project: projectName ?? 'this project', add: () => setTimeout(() => editorRef.current?.type('#'), 0) } : undefined}
    />
  )
  // Where the next run starts (#2394): this machine, or a host the project's modules bring, a line of the menu.
  // Launcher-only: a session already runs where it was started. With no host there is nothing to pick.
  const runOnEl = inAgent || hosts.length === 0 ? null : (
    <RunOnMenu
      busy={busy}
      connection={{
        noProject,
        onSelectLocal: () => selectHost(null),
        hosts,
        selectedHostId,
        onSelectHost: (id: string) => selectHost(id),
      }}
    />
  )

  // The send is a single icon press, on a session's page and on the launcher alike, that only shows
  // once the box has something to send (#721), words, an image or a file: it grows in from the middle as it fades in, and its room opens
  // with it, by a negative margin (0 <- -w) rather than its width, so the text to its left gives way
  // smoothly; `aria-hidden` while empty keeps it out of the a11y tree. Its name and tooltip say what
  // it does ("Start agent" on the launcher).
  // What holds the presses back, said on both in place of what they do.
  const heldTip = busy ? submitBusyLabel : down ? (inAgent ? 'OpenAgent is not answering: a message sent goes once it is back' : 'OpenAgent is not answering') : attachHold
  // Beside Queue, the send says what "now" means.
  const submitTip = heldTip ?? `${submitLabel}${queueLabel ? ': the agent reads it at its next step' : ''}  (Enter · Shift+Enter for a new line)`
  const queueTip = heldTip ?? `${queueLabel}: the agent reads it when its turn ends  (${shortcut('Enter')})`
  // Enter's press is the solid one, so while ⌘/Ctrl is held in the text, which makes Enter queue, Queue
  // is drawn as that one and the send as the quiet one; they stay where they are, so a click mid-hold
  // lands where it was aimed. Only the text's keys count: a focused press or a menu takes no ⌘Enter as Queue.
  const mod = useModHeld(target => typedInto(target) && target instanceof Node && !!textArea.current?.contains(target))
  const swapped = mod.held && queueLabel !== undefined
  /** One of the slot's presses: `later`, the Queue press, else the send. */
  const press = (later: boolean) => {
    const spins = busy && sendingLater === later
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              type={later ? 'button' : 'submit'}
              variant={later === swapped ? 'default' : 'ghost'}
              size="icon-sm"
              onClick={later ? () => submit(undefined, true) : submit}
              disabled={held || !hasMessage}
              aria-hidden={!hasMessage}
              tabIndex={hasMessage ? undefined : -1}
              aria-label={later ? queueLabel : submitLabel}
              className={cn(
                // `disabled:opacity-*` overrides the base (the button is disabled while empty/busy), so the
                // hidden state must force it to 0 and the shown state back to full for the busy spinner.
                'relative shrink-0 transition-[margin,opacity,scale,color,background-color] duration-180 ease-out motion-reduce:transition-none max-md:after:absolute max-md:after:-inset-2',
                IN_BOX,
                hasMessage
                  ? // Full while it spins; faded while something else holds it (another press sending, OpenAgent not answering).
                    cn('ml-0 scale-100 opacity-100', spins ? 'disabled:opacity-100' : 'disabled:opacity-40')
                  // The hidden press takes no room: its own width (1.75rem) back.
                  : 'pointer-events-none -ml-7 scale-50 opacity-0 disabled:opacity-0',
              )}
            />
          }
        >
          {spins ? <Loader2 className="h-4 w-4 animate-spin" /> : later ? <ListEnd className="h-4 w-4" /> : <ArrowUp className="h-4 w-4" />}
        </TooltipTrigger>
        <TooltipContent>{later ? queueTip : submitTip}</TooltipContent>
      </Tooltip>
    )
  }

  // One slot, three states (#1455): with an idleControl, the empty box shows it (Stop / Resume)
  // and typing swaps in the send arrow, with Queue before it while the agent works — instead of the
  // launcher's collapse-to-nothing.
  const slotEl = !hasMessage && idleControl ? idleControl : (
    <>
      {queueLabel !== undefined && press(true)}
      {press(false)}
    </>
  )

  // Every note at once, stacked up from the prompt area; none moves the box or what is typed in it. A note
  // is a card, so it stands the step between two cards from the prompt area and from the next note: 12.
  const notesSlot = useContext(BoxNotes)
  const notesEl = (
    <div className={cn('flex flex-col gap-3 empty:hidden', notesUnder ? 'pt-2' : 'pb-3')}>
      {notes}
      {attachNote !== null && <p role="status" className="rounded-md bg-background px-2 py-0.5 text-xs text-muted-foreground">{attachNote}</p>}
    </div>
  )

  // A press on the box around its text (the padding under its one line, the gaps beside the buttons)
  // gives the text the keyboard. Left to the browser, it goes to the nearest focusable thing, the
  // scroll area's viewport, where what is typed next goes nowhere: as when the box is clicked to
  // shut Session setup. A press on a control, on the text itself, or in a menu drawn from the box
  // (a portal: inside it for React, not in the page) is the browser's.
  const onBoxPress = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target
    if (event.button !== 0 || !(target instanceof Element) || !event.currentTarget.contains(target)) return
    if (target.closest('[contenteditable], button, a, input, textarea, select, label, [role="button"], [data-slot="scroll-area-scrollbar"]')) return
    const text = event.currentTarget.querySelector('[contenteditable="true"]')
    if (!text) return
    event.preventDefault()
    // Already there, the caret stays where it was; else it goes after what is typed.
    if (document.activeElement !== text) editorRef.current?.focus()
  }

  return (
    <>
      <div className="group/composer relative">
        {overBox}

        {/* The box, as Claude Code's: the raised surface, the commands menu (+) at its left, the text,
            and the send at its right (the launcher's "Start agent"), the two kept at the last line. One
            line tall when empty, growing with what is typed. The editor is borderless: the edge is the box's.
            The two stand 5 from the box's edges on every side, their corners following its corner (IN_BOX);
            on a touch screen, where the text's line is 24 high, 7, so they sit on its middle. */}
        {/* The images and files it goes with stand in a row above the text, inside the box; a drop anywhere on the
            box, or a paste into it, adds one. Files dragged over it light its edge in the primary colour: a place to drop, which focus is not. */}
        <div className={TRAY}>
          <div
            ref={surface}
            data-slot="message-box"
            className={cn(BOX, dragging && 'border-primary!')}
            onPasteCapture={onPaste}
            onDragOverCapture={onDragOver}
            onDragLeave={onDragLeave}
            onDropCapture={onDrop}
            onMouseDown={onBoxPress}
            {...mod.handlers}
          >
            <ImageTiles tiles={attachments.attachments.map(one => ({ key: one.key, src: one.src, going: one.name === undefined && one.error === undefined, error: one.error, ...(one.file ? { file: one.file } : {}) }))} onRemove={attachments.remove} className="px-2 pt-2" />
            {/* The files that go with it, a chip each, as the images do: seen without opening a menu. */}
            {shownAttached && shownAttached.length > 0 && (
              <ul aria-label="Files" className="flex flex-wrap gap-1.5 px-2 pt-2">
                {shownAttached.map(path => (
                  <li key={path} title={path} className="flex max-w-[16rem] items-center gap-1 rounded-md border border-border bg-background py-0.5 pr-0.5 pl-1.5 text-xs">
                    <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{path.split('/').pop()}</span>
                    {onDetach && (
                      <button type="button" aria-label={`Take ${path} off`} onClick={() => onDetach(path)} className="focus-ring flex size-4 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground">
                        <X className="size-3" aria-hidden />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-end">
              <div className="-mr-2 flex shrink-0 items-center p-1 pointer-coarse:p-1.5 pointer-coarse:pr-1">{commandsEl}</div>
              <div ref={textArea} className="min-w-0 flex-1">{editorEl}</div>
              <div className="flex shrink-0 items-center gap-1 p-1 pointer-coarse:p-1.5 pointer-coarse:pl-1">{slotEl}</div>
            </div>
            <input
              ref={fileInput}
              type="file"
              {...(fileStore ? {} : { accept: 'image/*' })}
              multiple
              hidden
              onChange={event => {
                const picked = [...(event.target.files ?? [])]
                event.target.value = ''
                if (picked.length > 0) addFiles(picked)
              }}
            />
            {onBox}
          </div>

          {/* How it runs, under the box (his pick A, 2026-11-27): the one button at the left, on the box's own edge, and in a
              session, at the right, its pull requests, on as many lines as they need (#3034), or the step that waits, then how full its context is. */}
          <TooltipsPastBox value={surface}>
            <div className="relative mt-1 flex items-end gap-2">
              <div className={rowClass}>
                <div className={rowLeftClass}>
                  {controlBox && <BoxMenu setup={setup ?? NO_SETUP} controls={controlBox} busy={busy} runOn={runOnEl} box={surface} text={textArea} />}
                  {ranOn}
                </div>
                {rowEnd}
              </div>
              {sessionContext && <span className="flex h-8 shrink-0 items-center">{sessionContext}</span>}
            </div>
          </TooltipsPastBox>
        </div>
        {/* Last, so the box is the first thing drawn; laid over the page above the prompt area all the same, or under the row in the flow. */}
        {notesSlot ? createPortal(notesEl, notesSlot) : notesUnder ? notesEl : <div className="absolute inset-x-0 bottom-full z-10">{notesEl}</div>}
      </div>

      {savingPrompt && menu.saver && activeProjectId !== null && (
        <ModuleSlot package={menu.saver.package} label="Save prompt dialog">
          <menu.saver.Save
            projectId={activeProjectId}
            text={prompt}
            onDone={saved => {
              setSavingPrompt(false)
              if (saved) menu.reload()
              editorRef.current?.focus()
            }}
          />
        </ModuleSlot>
      )}
    </>
  )
})

/** `set` without `item`. */
function withOut(set: ReadonlySet<string>, item: string): ReadonlySet<string> {
  const next = new Set(set)
  next.delete(item)
  return next
}
