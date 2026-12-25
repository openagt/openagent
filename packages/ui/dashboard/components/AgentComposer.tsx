import { SESSIONS_ID } from '../../src/project-address.js'
import { useContext, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { IN_BOX } from '../lib/in-box.js'
import { Composer, type ComposerHandle } from './Composer.js'
import { sendMessage } from '../rpc/control.js'
import { useAction } from '../lib/use-action.js'
import { keepSentPick, sentOptions, useNextOptions, useRecordedOptions } from '../lib/next-options.js'
import { useSessionDefaults } from '../lib/session-defaults.js'
import { useStop } from '../lib/use-stop.js'
import { keepDraft, keepDraftAttachments, keptDraft, keptDraftAttachments } from '../lib/draft-handoff.js'
import { splitAttachments } from '../lib/attachments.js'
import { DaemonDown } from '../lib/use-daemon-health.js'
import { untilReached } from '../lib/rpc.js'
import { Button } from './ui/button.js'
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip.js'
import { AutoMenu, autoSaid, IN_FOLDER, useAutoLevels } from './AutoMenu.js'
import { isPublishPick, type PublishPick } from '../../src/client.js'
import { useProjectLauncher } from '../lib/use-project-launcher.js'
import { promptWithContext, type ContextSet } from '../lib/use-context-set.js'
import { overlayOpen, pressed, shortcut } from '../lib/shortcut.js'
import { useIsMobile } from '../lib/use-mobile.js'
import { worksInFolder, type RunOptions } from '@openagt/hooks'
import type { ControlBox } from './Places.js'

/** Why the words a run never sent came back to the box: the person stopped it first, or it went on, or tried to, and ended without them. */
export type NotSent = 'stopped' | 'failed'
/** What puts the words a run never sent back in the box, with their images and files, and says why. */
export type GiveBack = (text: string, attachments: string[] | undefined, why: NotSent) => void
const NOT_SENT: Record<NotSent, string> = {
  stopped: 'Not sent: the session stopped first.',
  failed: 'Not sent: the session could not go on with it. Send it again to try once more.',
}

/** How long after an Esc that closed something a second Esc is still that press, said twice: a double press. */
const DOUBLE_PRESS_MS = 500

/** A message sent to a working agent that it has not read yet: shown waiting until it lands. */
export interface QueuedMessage {
  id: string
  text: string
  /** Sent with ⌘Enter: the agent reads it when its turn ends, not at its next step. */
  later: boolean
  /** The images and files it goes with, by the names the dashboard kept them under (`attachments.ts`). */
  attachments?: string[] | undefined
}

// One composer for a session, live or finished (#1026). Nothing stands above the box but a message
// queued: how the agent ended, that it works, a message that waits and subagents that still work
// are all said by the chat, and a question by its panel. Under it, at the right, its pull requests
// or the step that waits (NextStep).
//
// A send is always the same call, `sendMessage`: the person's words, the next prompt of the same
// conversation (#1774). What happens to them is the daemon's side of it: a run that is working
// reads them at its next step (Send now, Enter) or when its turn ends (Queue, ⌘Enter), as Claude
// Code's chat does — two presses beside each other while the agent works, so queuing is found
// without its key, and on a touch screen, which has none — and an ended run is continued with them through the project's resume hook — the same run, the
// same row, the same branch. The composer never remounts when the agent ends, so a half-typed
// message survives it.
//
// The empty box's submit slot is Stop while the agent is live, Esc its key, as in Claude Code: the
// agent ends its turn where it is, and a message continues it. Typing swaps the slot back to the
// send ↑.
export function AgentComposer({
  projectId,
  agentId,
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
  ranOn,
  step,
  overBox,
  options,
  codingAccount,
  under,
  sent,
}: {
  projectId: string
  /** Which run this addresses (#749). */
  agentId: string
  /** Whether the agent is still running: what a send does is the same call, the note differs. */
  live: boolean
  /** It ended on a question its card asks: a message is the answer, in the person's own words. */
  asked?: boolean
  files: string[]
  /** The ended run this box was shown for was continued: it goes live again, under the same id. Never a move to it: the answer may land once another session is shown. */
  onContinued?: ((intent: string) => void) | undefined
  /** A message is on its way to an ended run, with its images and files (`null`: it did not go through), so the feed shows it at once. */
  onSending?: ((text: string | null, attachments?: string[]) => void) | undefined
  /** A message went into a working run's inbox: until the agent reads it, the feed shows it
   *  waiting, or the send would look like nothing happened (#948). */
  onQueued?: ((message: QueuedMessage) => void) | undefined
  /** Set here to what puts a text and its images and files in the box to edit: Cancel and edit on a waiting message. */
  editInBox?: MutableRefObject<((text: string, attachments?: string[]) => void) | null> | undefined
  /** Set here to what hands the box back what the run never sent, with its images and files, after any draft, and says why it was not sent. */
  giveBack?: MutableRefObject<GiveBack | null> | undefined
  /** Set here to what gives the box the focus: a question answered from its card. */
  focusBox?: MutableRefObject<(() => void) | null> | undefined
  /** How full the session's context is, as a circle at the right of the row under the box, after its controls. */
  context?: ReactNode
  /** The shell's Context (#492), as the launcher's box has it (his pick): what is picked goes with the next message, said at its end, and is cleared once it went. */
  contextSet?: ContextSet | undefined
  /** How far the run takes its work, as its record says (`commit`, `branch`, `pr`, `merge`); absent, none. The "Auto" menu shows it and changes it from the next message on. */
  publish?: string | undefined
  /** A session with no project: the projects it has a copy of, by id, which the button under the box says. */
  under?: readonly string[] | undefined
  /** Where the session runs, in words, when that is not this computer: after the button under the box. */
  ranOn?: ReactNode
  /** The session's next step (`NextStep.tsx`): its label at the right of the row under the box, and its card, which opens on the box. */
  step?: { label: ReactNode; card: ReactNode } | undefined
  /** What stands right on the box: the messages queued for after the turn. */
  overBox?: ReactNode
  /** The session's run options, as its record keeps them: what its box's controls say (`composer.control`). */
  options?: RunOptions | undefined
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
  useEffect(() => setNotSent(false), [agentId])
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
  const { busy, error, run } = useAction(agentId)
  // The slot's Stop (#1455), its own press so a message send's busy beat cannot read as
  // "stopping", and the session menu's Stop the same press: one per run (`use-stop.ts`).
  const { stopping, error: stopError, stop: stopSession } = useStop(projectId, agentId, live)
  // OpenAgent is not answering: Stop cannot reach the agent, by the button or by Esc.
  const down = useContext(DaemonDown)
  // The "Auto" menu, as the launcher's (his pick): how far the run takes its work. A pick goes with
  // the next message and holds from it on. Sent to a working run, it shows until the run's record
  // says it, which is when its turn ends and it takes the message. Sent to an ended run, the menu
  // goes back to what the record says at once: a resume that fails before its run records the new
  // level keeps the old one, which must not read as changed.
  // Picked back to what the record says, there is nothing to send.
  const launcher = useProjectLauncher(projectId)
  // The levels offered, as the launcher's: every one with no project, the session's copies of repos being wherever each is.
  const autoProject = projectId !== SESSIONS_ID && launcher ? { id: projectId, name: projectId, ...(launcher.remote ? { remote: launcher.address ?? 'origin' } : {}) } : undefined
  const allLevels = useAutoLevels(projectId, autoProject)
  // One in the project's own folder stays there, and has no branch to take its work further: the folder is its only pick.
  const inFolder = worksInFolder(options)
  const levels = inFolder ? IN_FOLDER : allLevels
  const recorded: PublishPick = inFolder ? 'folder' : isPublishPick(publish) ? publish : 'nothing'
  const [picked, setPicked] = useState<PublishPick | null>(null)
  useEffect(() => setPicked(null), [agentId])
  // The session's controls: their options as its record keeps them, and what a control changed for the next message
  // (a repo to copy in, its Context, also from its Context meter), which goes with it and is dropped once it went.
  const [next, setNext] = useNextOptions(projectId, agentId)
  // The record as the box shows it: with the model and the effort a message sent picked, until the record takes them.
  const kept = useRecordedOptions(projectId, agentId, options)
  const defaults = useSessionDefaults(options?.profiles?.profile)
  const controlBox: ControlBox = { in: 'session', projectId, agentId, codingAccount, options: next ?? kept ?? {}, defaults: defaults?.options, recorded: kept ?? {}, onChange: setNext, busy, ...(projectId === SESSIONS_ID && under && under.length > 0 ? { under } : {}) }
  useEffect(() => {
    if (picked === recorded) setPicked(null)
  }, [picked, recorded])
  // The session shown now: a send's answer, back after another was picked, leaves that one's box and menus alone.
  const shown = useRef(agentId)
  shown.current = agentId
  /** Say `text` to the run with `attachments`, its images and files, `later` for after its turn. Resolves whether it went through; a refusal's words are shown. */
  const say = async (text: string, later: boolean, attachments: string[]): Promise<boolean> => {
    const wasLive = live
    // An ended run's continuation takes seconds to write its first line; the message shows now.
    if (!wasLive) {
      if (attachments.length > 0) onSending?.(text, attachments)
      else onSending?.(text)
    }
    const id = crypto.randomUUID()
    const went = next !== null ? sentOptions(next, kept) : undefined
    const extras = { ...splitAttachments(attachments), ...(went !== undefined ? { options: went } : {}) }
    // To an ended run, the level goes only when one was picked, and how it is sent only with images, files or changed options.
    const send = () => {
      if (wasLive) return sendMessage(projectId, text, agentId, picked, { id, ...(later ? { later } : {}), ...extras })
      if (Object.keys(extras).length > 0) return sendMessage(projectId, text, agentId, picked, extras)
      return picked !== null ? sendMessage(projectId, text, agentId, picked) : sendMessage(projectId, text, agentId)
    }
    // Sent is sent: one that meets OpenAgent restarting goes once it is back, also after the page was left.
    const outcome = await run(
      () => untilReached(send),
      'Could not send. Your text is kept, try again.',
    )
    if (!outcome.ok) {
      if (!wasLive) onSending?.(null)
      return false
    }
    if (shown.current === agentId && !wasLive) setPicked(null)
    // What the controls changed went with it: the record says it from here on, the model and the effort once the session took them.
    if (went !== undefined) keepSentPick(projectId, agentId, wasLive ? id : undefined, went, options)
    setNext(null)
    if (wasLive) onQueued?.({ id, text, later, ...(attachments.length > 0 ? { attachments } : {}) })
    // An ended run goes live again under the same id: tell the shell, which keeps its feed (#762).
    else onContinued?.(text)
    return true
  }

  const send = async (text: string, { later, attachments }: { later: boolean; attachments: string[] }): Promise<void> => {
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
    const went = await say(message, later, attachments)
    const box = shown.current === agentId ? composerRef.current : null
    if (box) {
      if (went) setNotSent(false)
      else {
        if (draft) box.restore(draft)
        for (const path of sent ?? []) contextSet?.add(path)
      }
    } else if (!went) {
      // The page is closed or shows another session by now: the message goes back as it went, its Context line included, to the
      // draft of the session it was written in, after what that holds, as its append puts them.
      const draftKey = `${projectId}:${agentId}`
      const kept = keptDraft(draftKey)
      keepDraft(draftKey, kept === undefined ? message : `${kept}\n\n${message}`)
      keepDraftAttachments(draftKey, [...attachments, ...keptDraftAttachments(draftKey)])
    }
  }

  // Esc stops the agent, as in Claude Code, also typed in the box, unless it closes something open
  // first: a menu, a dialog, the box's own suggestions. Read before anything on the page takes the
  // key, while what it closes still reads open. An Esc straight after the one that closed something
  // is the same press to a person, and a key held down is no press: neither stops the agent.
  const closedAt = useRef(-Infinity)
  useEffect(() => {
    if (!live) return
    const onKey = (event: KeyboardEvent) => {
      if (!pressed(event, 'stop')) return
      if (overlayOpen() || document.querySelector('.ProseMirror[aria-expanded="true"]')) return void (closedAt.current = Date.now())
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
            onClick={stopSession}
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
        key={agentId}
        ref={composerRef}
        draftKey={`${projectId}:${agentId}`}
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
        ranOn={ranOn}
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
            {surfacedError && <p role="alert" className="rounded-md bg-background px-2 py-0.5 text-xs text-danger">{surfacedError}</p>}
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
