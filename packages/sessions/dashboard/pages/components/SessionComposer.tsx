import { CodeWords, Button, cn, overlayOpen, pressed, Tooltip, TooltipContent, TooltipTrigger, useAction, useIsMobile } from '@openagt/ui/module'
import { OpenAgentDownContext, keepDraft, keepDraftAttachments, keepSending, keptDraft, keptDraftAttachments, SESSIONS_ID, shortcut, untilReached } from '@openagt/ui/module/sessions'
import { AutoMenu, autoSaid, IN_FOLDER, useAutoLevels, useStop, type ControlBox } from '@openagt/sessions/parts'
import { useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { IN_BOX } from '../lib/in-box.js'
import { Composer, type ComposerHandle } from './Composer.js'
import { keepSentPick, sentOptions, useNextOptions, useRecordedOptions } from '../lib/next-options.js'
import { useSessionDefaults } from '../lib/session-defaults.js'
import { splitAttachments } from '../lib/attachments.js'
import { useProjectRemote } from '../lib/use-project-remote.js'
import { projectSessions } from '../../parts/server.js'
import { isPublishPick, type PublishPick } from '../../../src/in-dashboard/publish-levels.js'
import { promptWithContext, type ContextSet } from '../lib/use-context-set.js'
import { worksInFolder } from '@openagt/sessions/browser'
import type { SessionOptions } from '../../../src/session-options.js'

/** Why the words a session never sent came back to the box: the person stopped it first, or it went on, or tried to, and ended without them. */
export type NotSent = 'stopped' | 'failed'
/** What puts the words a session never sent back in the box, with their images and files, and says why. */
export type GiveBack = (text: string, attachments: string[] | undefined, why: NotSent) => void
const NOT_SENT: Record<NotSent, string> = {
  stopped: 'Not sent: the session stopped first.',
  failed: 'Not sent: the session could not continue. Try sending it again.',
}

/** How long after a press a second one is still that press, said twice: an Esc after the one that closed something, a
 *  click after the one on Send, whose place Stop takes. */
const DOUBLE_PRESS_MS = 500

/** A message sent to a working agent that it has not read yet: shown waiting until it lands. */
export interface QueuedMessage {
  id: string
  text: string
  /** Sent with ⌘Enter: the agent reads it when its turn ends, not at its next step. */
  later: boolean
  /** The images and files it goes with, by the names the dashboard kept them under (`attachments.ts`). */
  attachments?: string[] | undefined
  /** Sent while a Stop was on its way: the session may have ended just before it, and then goes on with it. */
  stopping?: true
}

// One composer for a session, live or finished (#1026). Nothing stands above the box but a message
// queued: how the agent ended, that it works, a message that waits and subagents that still work
// are all said by the chat, and a question by its panel. Under it, at the right, its pull requests
// or the step that waits (NextStep).
//
// A send is always the same call, `message`: the person's words, the next prompt of the same
// conversation (#1774). What happens to them is OpenAgent's side of it: a session that is working
// reads them at its next step (Send now, Enter) or when its turn ends (Queue, ⌘Enter), as Claude
// Code's chat does — two presses beside each other while the agent works, so queuing is found
// without its key, and on a touch screen, which has none — and an ended session is continued with them through the project's resume hook — the same session, the
// same row, the same branch. The composer never remounts when the agent ends, so a half-typed
// message survives it.
//
// The empty box's submit slot is Stop while the agent is live, Esc its key, as in Claude Code: the
// agent ends its turn where it is, and a message continues it. Typing swaps the slot back to the
// send ↑.
export function SessionComposer({
  projectId,
  sessionId,
  live,
  asked = false,
  files,
  onContinued,
  onSending,
  onQueued,
  editInBox,
  giveBack,
  focusBox,
  context,
  contextSet,
  publish,
  step,
  overBox,
  options,
  codingAccount,
  under,
  sent,
}: {
  projectId: string
  /** Which run this addresses (#749). */
  sessionId: string
  /** Whether the agent is still running: what a send does is the same call, the note differs. */
  live: boolean
  /** It ended on a question its card asks: a message is the answer, in the person's own words. */
  asked?: boolean
  files: string[]
  /** The ended session this box was shown for was continued: it goes live again, under the same id. Never a move to it: the answer may land once another session is shown. */
  onContinued?: ((intent: string) => void) | undefined
  /** A message is on its way to an ended session, with its images and files (`null`: it did not go through), so the feed shows it at once. */
  onSending?: ((text: string | null, attachments?: string[]) => void) | undefined
  /** A message went into a working session's inbox: until the agent reads it, the feed shows it
   *  waiting, or the send would look like nothing happened (#948). */
  onQueued?: ((message: QueuedMessage) => void) | undefined
  /** Set here to what puts a text and its images and files in the box to edit: Cancel and edit on a waiting message. */
  editInBox?: MutableRefObject<((text: string, attachments?: string[]) => void) | null> | undefined
  /** Set here to what hands the box back what the session never sent, with its images and files, after any draft, and says why it was not sent. */
  giveBack?: MutableRefObject<GiveBack | null> | undefined
  /** Set here to what gives the box the focus: a question answered from its card. */
  focusBox?: MutableRefObject<(() => void) | null> | undefined
  /** How full the session's context is, as a circle at the right of the row under the box, after its controls. */
  context?: ReactNode
  /** The page's Context (#492), as the launcher's box has it (his pick): what is picked goes with the next message, said at its end, and is cleared once it went. */
  contextSet?: ContextSet | undefined
  /** How far the session takes its work, as its record says (`commit`, `branch`, `pr`, `merge`); absent, none. The "Auto" menu shows it and changes it from the next message on. */
  publish?: string | undefined
  /** A session with no project: the projects it has a copy of, by id, which the button under the box says. */
  under?: readonly string[] | undefined
  /** The session's next step (`NextStep.tsx`): its label at the right of the row under the box, and its card, which opens on the box. */
  step?: { label: ReactNode; card: ReactNode } | undefined
  /** What stands right on the box: the messages queued for after the turn. */
  overBox?: ReactNode
  /** The session's options, as its record keeps them: what its box's controls say (`composer.control`). */
  options?: SessionOptions | undefined
  codingAccount?: string | undefined
  /** The messages the person sent in the session, oldest first: ↑ and ↓ bring them back into the empty box. */
  sent?: readonly string[] | undefined
}) {
  const composerRef = useRef<ComposerHandle>(null)
  useEffect(() => {
    if (!editInBox) return
    editInBox.current = (text, attachments = []) => {
      composerRef.current?.edit(text)
      composerRef.current?.restore({ text: undefined, attachments })
    }
    return () => {
      editInBox.current = null
    }
  }, [editInBox])
  // Messages handed back unsent: said above the box, with why, until the next send, or another session.
  const [notSent, setNotSent] = useState<NotSent | false>(false)
  useEffect(() => setNotSent(false), [sessionId])
  useEffect(() => {
    if (!giveBack) return
    giveBack.current = (text, attachments = [], why) => {
      composerRef.current?.append(text)
      composerRef.current?.restore({ text: undefined, attachments })
      setNotSent(why)
    }
    return () => {
      giveBack.current = null
    }
  }, [giveBack])
  useEffect(() => {
    if (!focusBox) return
    focusBox.current = () => composerRef.current?.focus()
    return () => {
      focusBox.current = null
    }
  }, [focusBox])
  const phone = useIsMobile()
  // A touch screen has no keys to name: its pointer is a finger. A phone's box has no room for them either.
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  const { busy, error, run } = useAction(sessionId)
  // The slot's Stop (#1455), its own press so a message send's busy beat cannot read as
  // "stopping", and the session menu's Stop the same press: one per session (`use-stop.ts`).
  const { stopping, error: stopError, stop: stopSession } = useStop(projectId, sessionId, live)
  // OpenAgent is not answering: Stop cannot reach the agent, by the button or by Esc.
  const down = useContext(OpenAgentDownContext)
  const isDown = useRef(down)
  isDown.current = down
  // The "Auto" menu, as the launcher's (his pick): how far the session takes its work. A pick goes with
  // the next message and holds from it on. Sent to a working session, it shows until the session's record
  // says it, which is when its turn ends and it takes the message. Sent to an ended session, the menu
  // goes back to what the record says at once: a resume that fails before its session records the new
  // level keeps the old one, which must not read as changed.
  // Picked back to what the record says, there is nothing to send.
  const remote = useProjectRemote(projectId)
  // The levels offered, as the launcher's: every one with no project, the session's copies of repos being wherever each is.
  const autoProject = projectId !== SESSIONS_ID && remote ? { id: projectId, name: projectId, ...(remote.remote ? { remote: remote.address ?? 'origin' } : {}) } : undefined
  const allLevels = useAutoLevels(projectId, autoProject)
  // One in the project's own folder stays there, and has no branch to take its work further: the folder is its only pick.
  const inFolder = worksInFolder(options)
  const levels = inFolder ? IN_FOLDER : allLevels
  const recorded: PublishPick = inFolder ? 'folder' : isPublishPick(publish) ? publish : 'nothing'
  const [picked, setPicked] = useState<PublishPick | null>(null)
  useEffect(() => setPicked(null), [sessionId])
  // The session's controls: their options as its record keeps them, and what a control changed for the next message
  // (a repo to copy in, its Context, also from its Context meter), which goes with it and is dropped once it went.
  const [next, setNext] = useNextOptions(projectId, sessionId)
  // The record as the box shows it: with the model and the effort a message sent picked, until the record takes them.
  const kept = useRecordedOptions(projectId, sessionId, options)
  const defaults = useSessionDefaults(options?.profiles?.profile)
  const controlBox: ControlBox = { in: 'session', projectId, sessionId, codingAccount, options: next ?? kept ?? {}, defaults: defaults?.options, recorded: kept ?? {}, onChange: setNext, busy, ...(projectId === SESSIONS_ID && under && under.length > 0 ? { under } : {}) }
  useEffect(() => {
    if (picked === recorded) setPicked(null)
  }, [picked, recorded])
  // The session shown now: a send's answer, back after another was picked, leaves that one's box and menus alone.
  const shown = useRef(sessionId)
  shown.current = sessionId
  /** Say `text` to the session with `attachments`, its images and files, `later` for after its turn. Resolves whether it went through; a refusal's words are shown. `unreached` is called each time it did not reach OpenAgent, and goes again. */
  const say = async (text: string, later: boolean, attachments: string[], unreached: () => void): Promise<boolean> => {
    const wasLive = live
    const wasStopping = stopping
    // An ended session's continuation takes seconds to write its first line; the message shows now.
    if (!wasLive) {
      if (attachments.length > 0) onSending?.(text, attachments)
      else onSending?.(text)
    }
    const id = crypto.randomUUID()
    const went = next !== null ? sentOptions(next, kept) : undefined
    const extras = { ...splitAttachments(attachments), ...(went !== undefined ? { options: went } : {}) }
    const send = () => projectSessions.message(projectId, { sessionId, text, ...(picked !== null ? { publish: picked } : {}), ...(wasLive ? { id } : {}), ...(wasLive && later ? { later } : {}), ...extras })
    // Sent is sent: one that meets OpenAgent restarting goes once it is back, also after the page was left.
    const outcome = await run(
      () => untilReached(() => send().catch((err: unknown) => (unreached(), Promise.reject(err)))),
      'Could not send. Your text is kept, try again.',
    )
    if (!outcome.ok) {
      if (!wasLive) onSending?.(null)
      return false
    }
    if (shown.current === sessionId && !wasLive) setPicked(null)
    // What the controls changed went with it: the record says it from here on, the model and the effort once the session took them.
    if (went !== undefined) keepSentPick(projectId, sessionId, wasLive ? id : undefined, went, options)
    setNext(null)
    if (wasLive) onQueued?.({ id, text, later, ...(wasStopping ? { stopping: true as const } : {}), ...(attachments.length > 0 ? { attachments } : {}) })
    // An ended session goes live again under the same id: tell the shell, which keeps its feed (#762).
    else onContinued?.(text)
    return true
  }

  // Stop stands where Send stood as soon as the box empties: the second click of a double click on Send lands on it,
  // and is no Stop.
  const sentAt = useRef(-Infinity)
  const pressStop = () => {
    if (Date.now() - sentAt.current >= DOUBLE_PRESS_MS) stopSession()
  }

  const send = async (text: string, { later, attachments }: { later: boolean; attachments: string[] }): Promise<void> => {
    sentAt.current = Date.now()
    // The box is emptied as the message goes, so what is typed meanwhile stays; a message refused comes back to it
    // as the same draft: its chips, and the Context it went with.
    const sent = contextSet?.context
    const draft = composerRef.current?.clear()
    // The Context goes with the message, out of the set as the box empties: what is picked while it goes, a path it
    // went with picked again included, is the next message's, and its landing leaves the set alone.
    for (const path of sent ?? []) contextSet?.remove(path)
    // The box takes the next message at once, after a click on Send too; the answer leaves its focus and caret alone.
    composerRef.current?.focus()
    const message = sent ? promptWithContext(text, sent) : text
    // The message goes back as it went, its Context line included, to the draft of the session it was written in, after
    // what that holds, as its append puts them.
    const toDraft = () => {
      const draftKey = `${projectId}:${sessionId}`
      const kept = keptDraft(draftKey)
      keepDraft(draftKey, [kept, message].filter(Boolean).join('\n\n'))
      keepDraftAttachments(draftKey, [...attachments, ...keptDraftAttachments(draftKey)])
    }
    // While OpenAgent does not answer, only this page has the message: reloaded or closed, it leaves it in the draft.
    let waits = false
    const leaving = () => {
      if (!waits && !isDown.current) return
      toDraft()
      keepSending(sessionId, null)
    }
    window.addEventListener('pagehide', leaving)
    const went = await say(message, later, attachments, () => (waits = true))
    window.removeEventListener('pagehide', leaving)
    const box = shown.current === sessionId ? composerRef.current : null
    if (box) {
      if (went) setNotSent(false)
      else {
        if (draft) box.restore(draft)
        for (const path of sent ?? []) contextSet?.add(path)
      }
    } else if (!went) {
      // The page is closed or shows another session by now.
      toDraft()
    }
  }

  // Esc stops the agent, as in Claude Code, also typed in the box, unless it closes something open
  // first: a menu, a dialog, the box's own suggestions; or is pressed in what has an Esc of its own
  // (`data-own-escape`): the agent's browser, a design's canvas, a card the keyboard opened. Read before anything on the page takes the
  // key, while what it closes still reads open. An Esc straight after the one that closed something
  // is the same press to a person, and a key held down is no press: neither stops the agent.
  const closedAt = useRef(-Infinity)
  useEffect(() => {
    if (!live) return
    const onKey = (event: KeyboardEvent) => {
      if (!pressed(event, 'stop')) return
      const theirs = event.target instanceof Element && event.target.closest('[data-own-escape]') !== null
      if (theirs || overlayOpen() || document.querySelector('.ProseMirror[aria-expanded="true"]')) return void (closedAt.current = Date.now())
      if (event.repeat || Date.now() - closedAt.current < DOUBLE_PRESS_MS || stopping || down) return
      stopSession()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  // The empty box's slot control while the agent works: Stop, a quiet press with a small solid square,
  // its fill only under the pointer, its corner following the box's (IN_BOX).
  const idleControl = live ? (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={pressStop}
            loading={stopping}
            disabled={down}
            aria-label="Stop agent"
            // Stopping draws its spinner in full; off while OpenAgent is not answering, Stop is dimmed as any button off.
            className={cn('shrink-0 text-foreground', IN_BOX, stopping && 'opacity-100')}
          />
        }
      >
        {stopping ? <Loader2 className="h-4 w-4 animate-spin" /> : <span aria-hidden className="size-[11px] rounded-[3px] bg-current" />}
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-1.5">
        {stopping ? (
          'Stopping…'
        ) : (
          <>
            Stop
            <kbd className="flex h-5 items-center justify-center rounded-sm border border-hairline px-1 font-sans text-xs">Esc</kbd>
          </>
        )}
      </TooltipContent>
    </Tooltip>
  ) : undefined

  const surfacedError = error ?? stopError

  // What the menu button's hover says of the session's setup with its menu shut.
  const noProject = projectId === SESSIONS_ID
  const setupSaid = autoSaid(picked ?? recorded, levels)

  return (
    // The box stands on the chat's 16 inset at every width, as the chat's cards do, so on a desktop its
    // words, 16 inside it, stand on the chat's column (32 in, EventList).
    <div className="@container mx-auto w-full max-w-3xl px-4 pt-2 pb-4">
      <Composer
        // A box of its own per session, with the draft it was left with.
        key={sessionId}
        ref={composerRef}
        draftKey={`${projectId}:${sessionId}`}
        // A session opened takes what is typed next, as the launcher does; not on a phone, where the keyboard would rise over the chat.
        autoFocus={!phone}
        files={files}
        onSubmit={send}
        busy={busy}
        submitLabel={live ? 'Send now' : 'Send'}
        queueLabel={live ? 'Queue' : undefined}
        submitBusyLabel={live ? 'Sending…' : 'Continuing…'}
        inAgent
        {...(sent ? { sent } : {})}
        rowEnd={step?.label}
        onBox={step?.card}
        overBox={overBox}
        sessionContext={context}
        {...(contextSet ? { addContext: contextSet.add, removeContext: contextSet.remove } : {})}
        // The launcher's menu, the project fixed: the modules' rows, as the session's record keeps its
        // options; then, still a pick, "When it finishes". The files picked for the next message are chips in the box.
        controlBox={controlBox}
        setup={{
          said: setupSaid,
          lines: (
            <>
              <AutoMenu publish={picked ?? recorded} levels={levels} onPublish={pick => setPicked(pick === recorded ? null : pick)} />
            </>
          ),
        }}
        {...(!noProject && contextSet ? { attached: [...contextSet.context], onDetach: contextSet.toggle } : {})}
        idleControl={idleControl}
        notes={
          <>
            {surfacedError && <p role="alert" className="rounded-md bg-background px-2 py-0.5 text-xs text-danger"><CodeWords text={surfacedError} /></p>}
            {notSent && <p role="status" className="rounded-md bg-background px-2 py-0.5 text-xs text-muted-foreground">{NOT_SENT[notSent]}</p>}
          </>
        }
        // What the box can do, not what it is for: the keys for a working agent, as Claude Code's box
        // says them in the same place; a touch screen has none to name.
        placeholder={down ? 'OpenAgent is not answering' : live ? (touch || phone ? 'Message the agent…' : `Enter to send now, ${shortcut('Enter')} to queue`) : asked ? 'Or answer in your own words…' : 'Message the agent to continue it…'}
      />
    </div>
  )
}
