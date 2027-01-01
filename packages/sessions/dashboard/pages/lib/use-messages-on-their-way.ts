import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react'
import type { SessionEvent } from '../../../src/log/session-event.js'
import { useAction } from '@openagt/ui/module'
import { keepSending, keepWaiting, keptSending, keptWaiting, onKeptWaiting } from '@openagt/ui/module/sessions'
import { isPrompt } from '../../../src/browser.js'
import type { GiveBack, QueuedMessage } from '../components/SessionComposer.js'
import type { WaitingMessage } from '../components/ChatMessages.js'
import type { QueuedRow } from '../components/QueuedBar.js'
import { projectSessions } from '../../parts/server.js'
import { messageWords } from './attachments.js'
import { queuedInLog } from './queued-log.js'
import { dropSentPick, sentPickRead, useSentPick } from './next-options.js'

/** How long a message stays shown once its session's record says the session went on and ended without it: the lines of a leg that began on it may come after that record. */
const QUEUED_UNREAD_MS = 5_000
/** What a Send now the session refused says. */
const NOT_SENT_NOW = 'Could not send it now.'
const NOT_TAKEN_BACK = 'Could not take it back: the agent may still read it.'

/** A message sent to a working agent, with how many prompts its log held then: a later prompt of its text is it, read. */
type Queued = QueuedMessage & { prompts: number }
/** A message sent to continue an ended session: how many prompts the session had then, when its record said it ended then, and when it was sent. */
type Sending = { text: string; attachments?: string[]; prompts: number; endedAt: string | null; at: string }

function onVisibilityChange(changed: () => void): () => void {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}

/**
 * The messages on their way to an agent, shown in its feed until the agent's own line of each
 * arrives: the one just sent to the ended agent (`sending`, which `onSending` sets), or the prompt
 * this page just started it with; and the ones sent while it works that it has not read yet
 * (`waiting`, which `onQueued` adds to).
 */
export function useMessagesOnTheirWay(
  projectId: string,
  sessionId: string,
  shown: readonly SessionEvent[],
  /** How many prompts the session's log holds before the lines shown. */
  turnsBefore: number,
  /** The session is known to have ended: the list of sessions says so and its feed is in. */
  ended: boolean,
  /** Its record says it was stopped: what it had not read, it never will. A failed leg's process still sends its inbox as the next turn. */
  stopped: boolean,
  /** When its record says it last ended. */
  endedAt: string | undefined,
  startedWith: string | undefined,
  /** The images and files this page just started the agent with. */
  startedAttachments: string[] | undefined,
): {
  sending: string | undefined
  /** The images and files that message goes with. */
  sendingAttachments: string[] | undefined
  /** When that message was sent. */
  sentAt: string | undefined
  onSending: (text: string | null, attachments?: string[]) => void
  waiting: WaitingMessage[]
  /** The messages queued for after the turn, as the bar over the box shows them; a send now of one is on its way; why the session refused it. */
  queuedRows: QueuedRow[]
  queuedBusy: boolean
  queuedRefused: string | undefined
  onQueued: (message: QueuedMessage) => void
  /** Set by the composer to what puts a text back in its box: Cancel and edit on a waiting message. */
  editInBox: MutableRefObject<((text: string, attachments?: string[]) => void) | null>
  /** Set by the composer to what hands its box the messages the session never sent, with their images and files, and why. */
  giveBack: MutableRefObject<GiveBack | null>
} {
  // The message just sent to an ended session, shown at the end of the feed until its own prompt line
  // arrives: the continuation writes that line only once its coding agent answers, seconds later.
  // Kept per session in this browser, as the waiting ones are, so a reload shows it too.
  const [sent, setSent] = useState(() => ({ session: sessionId, message: keptSending<Sending>(sessionId) }))
  const sending = sent.session === sessionId ? sent.message : keptSending<Sending>(sessionId)
  const setSending = useCallback((message: Sending | null) => setSent({ session: sessionId, message }), [sessionId])
  useEffect(() => {
    if (sent.session === sessionId) keepSending(sessionId, sent.message)
  }, [sent, sessionId])
  // Counted in the whole log: the lines shown are its end, and more of it is shown on a scroll up.
  const prompts = turnsBefore + shown.filter(isPrompt).length
  useEffect(() => {
    if (sending && prompts > sending.prompts) setSending(null)
  }, [sending, prompts, setSending])
  const onSending = useCallback(
    (text: string | null, attachments?: string[]) => setSending(text === null ? null : { text, ...(attachments !== undefined && attachments.length > 0 ? { attachments } : {}), prompts, endedAt: endedAt ?? null, at: new Date().toISOString() }),
    [prompts, endedAt, setSending],
  )
  // The messages sent while the agent works that it has not read yet, each shown waiting until the
  // agent reads it: at its next step, where its `steered` line lands, or, sent for later or not
  // taken in time, as the prompt of its next turn. A turn that ended without reading one is no
  // reason to hand it back: its session goes on with it as soon as it can, as with one queued for after
  // the turn, and it waits shown until then. Only a session that will not send it gives its words back
  // to the box: one the person stopped, or one that went on and ended again without it. Kept per session in
  // this browser, so a visit or a reload shows them too, until the session's events say they are read,
  // and each tab open on the session takes the list another tab keeps, so a send there adds to it.
  const [kept, setKept] = useState(() => ({ session: sessionId, messages: keptWaiting<Queued>(sessionId) }))
  const queued = kept.session === sessionId ? kept.messages : keptWaiting<Queued>(sessionId)
  const setQueued = useCallback(
    (next: (was: Queued[]) => Queued[]) => setKept(was => ({ session: sessionId, messages: next(was.session === sessionId ? was.messages : keptWaiting<Queued>(sessionId)) })),
    [sessionId],
  )
  useEffect(() => {
    if (kept.session === sessionId) keepWaiting(sessionId, kept.messages)
  }, [kept, sessionId])
  useEffect(() => onKeptWaiting<Queued>(sessionId, messages => setKept({ session: sessionId, messages })), [sessionId])
  const isRead = useMemo(() => {
    const steered = new Set(shown.flatMap(e => (e.kind === 'driver' && e.event.type === 'steered' && e.event.id !== undefined ? [e.event.id] : [])))
    const starts = shown.filter(isPrompt).map(e => e.event.prompt)
    return (message: Queued) => steered.has(message.id) || starts.slice(Math.max(0, message.prompts - turnsBefore)).includes(message.text)
  }, [shown, turnsBefore])
  const unread = queued.filter(message => !isRead(message))
  // The model and the effort the last message picked are settled once the session read it: one it did not take is no longer shown.
  // A message this page saw waiting and waits on no longer was read.
  const seenWaiting = useRef(new Set<string>())
  const sentPick = useSentPick(projectId, sessionId)
  useEffect(() => {
    for (const message of queued) seenWaiting.current.add(message.id)
    sentPickRead(projectId, sessionId, id => seenWaiting.current.has(id) && !queued.some(message => message.id === id && !isRead(message)), prompts)
  }, [projectId, sessionId, queued, isRead, prompts, sentPick])
  useEffect(() => {
    if (unread.length !== queued.length) setQueued(() => unread)
  }, [unread.length, queued.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const giveBack = useRef<GiveBack | null>(null)
  const unreadNow = useRef(queued)
  unreadNow.current = queued
  // With the session open in two tabs, the words go to the one the person looks at.
  const onScreen = useSyncExternalStore(onVisibilityChange, () => document.visibilityState !== 'hidden', () => true)
  // How many of the session's legs ended after each count of prompts: the leg a message was sent to ends once after
  // the prompts it had then; a second end with no prompt since is a leg that went on, or tried to, without it.
  const ends = useMemo(() => {
    const after = new Map<number, number>()
    let count = turnsBefore
    for (const e of shown) {
      if (isPrompt(e)) count++
      else if (e.kind === 'end') after.set(count, (after.get(count) ?? 0) + 1)
    }
    return after
  }, [shown, turnsBefore])
  // Once the session no longer works: a stopped session sends nothing it had not read. Else a message with a turn begun after it
  // was sent was taken, by its words or not, and is never handed back as not sent: the person sent it once. One the session
  // went on without goes back to the box, said why.
  const fateOf = useCallback(
    (message: Queued, promptsThen: number, endsThen: ReadonlyMap<number, number>): 'taken' | 'stopped' | 'failed' | 'waits' => {
      if (stopped) return 'stopped'
      if (promptsThen > message.prompts) return 'taken'
      return (endsThen.get(message.prompts) ?? 0) >= 2 ? 'failed' : 'waits'
    },
    [stopped],
  )
  const promptsNow = useRef(prompts)
  promptsNow.current = prompts
  const endsNow = useRef(ends)
  endsNow.current = ends
  const settled = ended ? queued.filter(message => fateOf(message, prompts, ends) !== 'waits').length : 0
  // One sent as the session was stopping may have come once it had ended: it then goes on with it a moment later, and is not handed back.
  const atOnce = stopped && !queued.some(message => message.stopping)
  useEffect(() => {
    if (settled === 0 || !onScreen) return
    const timer = setTimeout(
      () => {
        const fates = new Map(unreadNow.current.map(message => [message.id, fateOf(message, promptsNow.current, endsNow.current)]))
        const lost = unreadNow.current.filter(message => fates.get(message.id) === 'stopped' || fates.get(message.id) === 'failed')
        if (lost.length > 0) giveBack.current?.(lost.flatMap(message => (message.text !== '' ? [message.text] : [])).join('\n\n'), lost.flatMap(message => message.attachments ?? []), stopped ? 'stopped' : 'failed')
        setQueued(was => was.filter(message => (fates.get(message.id) ?? 'waits') === 'waits'))
      },
      atOnce ? 0 : QUEUED_UNREAD_MS,
    )
    return () => clearTimeout(timer)
  }, [settled, stopped, atOnce, onScreen, fateOf, setQueued])
  // A session whose record ended again since the message was sent, and whose feed shows no prompt of it
  // five seconds on, as for the messages waiting above, never began on it: its words go back to the box.
  // The record can end before this page reads the lines of the leg that began on it. Again, not
  // later: the record's times are OpenAgent's clock, and this browser's may be another device's.
  useEffect(() => {
    if (!sending || endedAt === undefined || endedAt === sending.endedAt || !ended || !onScreen) return
    const timer = setTimeout(() => {
      // A turn begun since it was sent began on it: it went, whatever the feed matched it by.
      if (promptsNow.current <= sending.prompts) giveBack.current?.(sending.text, sending.attachments, stopped ? 'stopped' : 'failed')
      setSending(null)
    }, QUEUED_UNREAD_MS)
    return () => clearTimeout(timer)
  }, [sending, endedAt, ended, stopped, onScreen, setSending])
  const onQueued = useCallback((message: QueuedMessage) => setQueued(was => [...was, { ...message, prompts }]), [setQueued, prompts])
  // Cancel and edit puts the message back in the box; the composer says how.
  const editInBox = useRef<((text: string, attachments?: string[]) => void) | null>(null)
  // The messages sent with Enter are in the chat. Send now has the session read every one it has not yet at
  // once: one press, under the last of them, which says how it went, in that session.
  const now = useAction(sessionId)
  const queuedNow = useAction(`${sessionId}:queued`)
  // Taken back, a message's pick of the model and the effort is not the session's. A session that was not told still
  // reads the message: it is shown again (`again`), and why is said where its presses are.
  const withdraw = (id: string, said: typeof now, again: () => void) => {
    void said.run(() => projectSessions.withdraw(projectId, { sessionId, id }), NOT_TAKEN_BACK).then(done => {
      if (done.ok) dropSentPick(projectId, sessionId, id)
      else again()
    })
  }
  // Take a message back from the session; edited, it goes back into the box.
  const takeBack = (message: Queued, edit: boolean, again?: () => void) => {
    setQueued(was => was.filter(other => other.id !== message.id))
    withdraw(message.id, message.later ? queuedNow : now, () => {
      setQueued(was => [...was, message])
      again?.()
    })
    if (edit) editInBox.current?.(message.text, message.attachments)
  }
  const inChat = unread.filter(message => !message.later)
  const last = inChat.at(-1)?.id
  // Its turn over unread, it is the prompt the session goes on with: no step is left to hurry it to.
  const next = ended && !stopped
  const waiting: WaitingMessage[] = inChat.map(message => ({
    id: message.id,
    text: message.text,
    ...(message.attachments !== undefined ? { attachments: message.attachments } : {}),
    ...(next ? { next } : message.id === last ? { onSendNow: () => void now.run(() => projectSessions.sendNow(projectId, { sessionId }), NOT_SENT_NOW), sendingNow: now.busy, refused: now.error ?? undefined } : {}),
    onEdit: () => takeBack(message, true),
  }))
  // The ones queued for after the turn are in the bar over the box (`QueuedBar.tsx`): the ones the session's log says
  // it holds, wherever they were queued from (another device, a check of the project's: GitHub's comments), and
  // the ones this page queued with ⌘Enter that the log has not said yet. A send now of one has the session hand it to
  // the agent at its next step; this page's own then waits in the chat as the others do until it is read.
  const logged = useMemo(() => queuedInLog(shown), [shown])
  // Taken back or sent from this page: gone from the bar at once, not when the log says so a moment later.
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => setHandled(new Set()), [sessionId])
  const handle = (id: string) => setHandled(was => new Set([...was, id]))
  const unhandle = (id: string) => setHandled(was => new Set([...was].filter(other => other !== id)))
  // A send now of one: this page's own (`own`), once the session took it, waits in the chat as the others do.
  const sendQueuedNow = (id: string, own: boolean, sent?: () => void) => () =>
    void queuedNow.run(() => projectSessions.sendNow(projectId, { sessionId, id }), NOT_SENT_NOW).then(done => {
      if (!done.ok) return
      sent?.()
      if (own) setQueued(was => was.map(other => (other.id === id ? { ...other, later: false } : other)))
    })
  const ownRows: QueuedRow[] = unread
    .filter(message => message.later && !logged.said.has(message.id))
    .map(message => ({
      id: message.id,
      text: messageWords(message.text, message.attachments),
      onSendNow: sendQueuedNow(message.id, true),
      onEdit: () => takeBack(message, true),
      onRemove: () => takeBack(message, false),
    }))
  const loggedRows: QueuedRow[] = logged.queued
    .filter(message => !handled.has(message.id))
    .map(message => {
      const own = queued.find(other => other.id === message.id)
      const again = () => unhandle(message.id)
      return {
        id: message.id,
        text: messageWords(message.text, message.attachments),
        onSendNow: sendQueuedNow(message.id, own !== undefined, () => handle(message.id)),
        onEdit: () => {
          handle(message.id)
          if (own) takeBack(own, true, again)
          else {
            withdraw(message.id, queuedNow, again)
            editInBox.current?.(message.text, message.attachments)
          }
        },
        onRemove: () => {
          handle(message.id)
          if (own) takeBack(own, false, again)
          else withdraw(message.id, queuedNow, again)
        },
      }
    })
  const queuedRows = [...loggedRows, ...ownRows]
  // The message sent to the ended session, until its prompt line is in.
  const pending = sending && prompts <= sending.prompts ? sending : undefined
  return {
    // A session just started writes its prompt line only once its record is saved and its checkout made.
    // Told apart from the prompts in the same draw that brings the prompt's line, not an effect
    // later: for that one frame the message was in the chat twice.
    sending: pending?.text ?? (startedWith !== undefined && prompts === 0 ? startedWith : undefined),
    sendingAttachments: pending ? pending.attachments : startedWith !== undefined && prompts === 0 ? startedAttachments : undefined,
    sentAt: pending?.at,
    onSending,
    waiting,
    queuedRows,
    queuedBusy: queuedNow.busy,
    queuedRefused: queuedNow.error ?? undefined,
    onQueued,
    editInBox,
    giveBack,
  }
}
