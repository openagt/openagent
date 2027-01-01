import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ChevronRight, X } from 'lucide-react'
import { CodeWords, cn } from '@openagt/ui/module'
import { ChatParts, partPrs, type UiChatPartProps, RowsOfSession, usePressSaid, WorkRowPlace } from '@openagt/sessions/parts'
import { labelledPrs } from '../lib/labelled-prs.js'
import { askActivity } from '../lib/panes.js'
import { WorkRows } from './EarlierPrRows.js'
import { PrLabels } from './PrLabels.js'

// A session's next step, at its message box (his picks, 12-09). Its label stands at the right of the
// row under the box: the session's pull requests (`PrLabels`; of
// many, only open ones, `labelledPrs`), or, with none there, the step that waits by its press's words. While the session works the modules' labels are
// drawn with no request too: they read its requests, and so find one it opens on the way. Its card opens on the box itself, at the box's
// right edge, while the pointer or the keyboard is on the label or on the card, and at a tap of the
// label on a touch screen. The step's words are its press as well while one repo alone waits: Open PR
// is one press, not a card with Open PR again in it; with more, they open the card. It shows one repo's row as the Activity panel says it (the modules'
// rows of `chat.part` at `work`): a pull request's label opens its own request's row (`data-pr-url`), with its
// step's press while one waits, and "Merged" in place of a press once it merged; the step's words
// open the first row with a step waiting. "N more" says the other rows waiting that no label leads
// to, and opens the Activity panel. Nothing to show, no card: the labels are then what they are
// alone, links to their requests. A press that leaves nothing to press next (a merge, a pull request
// set to merge once its checks pass) leaves its words on the card, until the next step or the session's
// request moving on. Work the person discarded (its row's `setAside`) waits on nobody: the step's
// words and "N more" leave it out, its label still opens it, and its steps stay in the Activity panel. Why a press was refused
// is not the card's to hide: it is said whole, above the box, until it is dismissed.

/** The rows of the card with a step waiting: a row whose next step is offered (`HandoffOffers`' press), and whose work the person did not discard. */
const waiting = (card: HTMLElement) => [...card.querySelectorAll<HTMLElement>('[data-work-row]:not([data-set-aside])')].filter(row => row.querySelector('[data-next-step]') !== null)

/** The pull request's label within `place` that `target` is in. */
const prLabelOf = (target: EventTarget | null, place: HTMLElement | null): Element | null => {
  const found = target instanceof Element ? target.closest('[data-pr-url]') : null
  return found && place?.contains(found) ? found : null
}

/** The pull request a label is of, by its address (`PrLabels` has it, as `WorkRow` does). */
const prUrlOf = (label: Element | null): string | null => label?.getAttribute('data-pr-url') ?? null

/** Whether `label` stands on a line above `other`'s: between it and the card. */
const isAbove = (label: Element, other: Element): boolean => label.getBoundingClientRect().top < other.getBoundingClientRect().top

/**
 * Whether `target` is what the next step's card does not open over: a pull request's checks mark (`pr.checks`,
 * `data-checks-mark`), a link with a card of its own, or the count of the open ones with no label (`data-more-prs`), a press to the Activity panel.
 */
const hasOwnPress = (target: EventTarget | null): boolean => target instanceof Element && target.closest('[data-checks-mark], [data-more-prs]') !== null

/** How long the card stays once the pointer has left it and its label: the time to cross from one to the other. */
const LEAVE_MS = 150

/** A label's look, as a pull request's (`PrLabels`). */
const LABEL = 'inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border px-2 text-xs text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'

export function useNextStep(session: UiChatPartProps): {
  /** At the right of the row under the box. */
  label: ReactNode
  /** Inside the box, which it lies on: drawn always, since the step is read from its rows, and seen while it is open. */
  card: ReactNode
  /** Above the box: why a press was refused. */
  refused: ReactNode
} {
  const [rows, setRows] = useState<HTMLDivElement | null>(null)
  // The pull request whose label the pointer or the keyboard is on (or a tap was), by its address.
  const [aim, setAim] = useState<string | null>(null)
  const prs = partPrs(session)
  // The ones with a label: of many, only open ones. With none, the step that waits is the label, as with no request.
  const { shown: labels } = labelledPrs(prs)
  const labelled = labels.map(pr => pr.url).join('\n')
  // What the rows hold now: how many wait, how many of them no label leads to besides the one shown, and which the shown one is, by its repo and its press's words.
  const [now, setNow] = useState<{ count: number; more: number; step: string }>({ count: 0, more: 0, step: '' })
  const read = useCallback(() => {
    if (!rows) return
    const all = [...rows.querySelectorAll<HTMLElement>('[data-work-row]')]
    const ready = waiting(rows)
    const urls = labelled === '' ? [] : labelled.split('\n')
    // The card shows one row and no other: the aimed request's, with labels; else the first with a step waiting.
    const first = urls.length > 0 ? all.find(row => aim !== null && row.getAttribute('data-pr-url') === aim) : ready[0]
    for (const row of all) row.hidden = row !== first
    const more = ready.filter(row => row !== first && !urls.includes(row.getAttribute('data-pr-url') ?? '')).length
    const step = first ? `${first.getAttribute('aria-label') ?? ''}\n${first.querySelector('[data-next-step]')?.textContent ?? ''}` : ''
    setNow(was => (was.count === ready.length && was.more === more && was.step === step ? was : { count: ready.length, more, step }))
  }, [rows, aim, labelled])
  useLayoutEffect(() => {
    read()
    if (typeof MutationObserver === 'undefined' || !rows) return
    // Read and drawn in one go: `read` hides the rows at once, so a card drawn a task later stood empty
    // between the two while the press's words were still to come.
    const observer = new MutationObserver(() => flushSync(read))
    observer.observe(rows, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-next-step', 'data-set-aside', 'data-pr-url'] })
    return () => observer.disconnect()
  }, [read, rows])
  // What the last press said, while no step waits: once the session's request moves on it is old news.
  const { said, forget } = usePressSaid(session.projectId, session.sessionId)
  const prState = session.pr?.state
  const prSeen = useRef(prState)
  useEffect(() => {
    if (prSeen.current !== prState) forget()
    prSeen.current = prState
  }, [prState, forget])
  const refused = said?.error === true ? said.text : undefined
  const showing = now.step !== ''
  const saying = !showing && said !== undefined && refused === undefined
  const holds = showing || saying
  const more = now.more

  const [open, setOpen] = useState(false)
  const shown = open && holds
  const labelEl = useRef<HTMLSpanElement>(null)
  const cardEl = useRef<HTMLDivElement>(null)
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  const aiming = useRef<ReturnType<typeof setTimeout>>(undefined)
  // The label the card was last aimed from.
  const aimedFrom = useRef<Element | null>(null)
  const touched = useRef(false)
  // The tap is on the label whose card is open: it is the label's own.
  const tappedOpen = useRef(false)
  const stay = useCallback(() => {
    clearTimeout(leaving.current)
    setOpen(true)
  }, [])
  const leave = useCallback(() => {
    clearTimeout(leaving.current)
    clearTimeout(aiming.current)
    const close = () => {
      // Kept while a menu its press opened is open, and while the keyboard is in it.
      const active = document.activeElement
      const keyed = active instanceof HTMLElement && (cardEl.current?.contains(active) || labelEl.current?.contains(active)) && active.matches(':focus-visible')
      if (cardEl.current?.querySelector('[aria-expanded="true"]') || keyed) leaving.current = setTimeout(close, LEAVE_MS * 2)
      else setOpen(false)
    }
    leaving.current = setTimeout(close, LEAVE_MS)
  }, [])
  useEffect(
    () => () => {
      clearTimeout(leaving.current)
      clearTimeout(aiming.current)
    },
    [],
  )
  // A tap or a press anywhere else closes it: a touch screen has no pointer to leave with.
  useEffect(() => {
    if (!shown) return
    const outside = (event: globalThis.PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || cardEl.current?.contains(target) || labelEl.current?.contains(target) || cardEl.current?.querySelector('[aria-expanded="true"]')) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [shown])
  const aimAt = (event: { target: EventTarget | null }) => {
    const label = prLabelOf(event.target, labelEl.current)
    if (!label) return
    aimedFrom.current = label
    setAim(prUrlOf(label))
  }
  // Labels on several lines: the pointer on its way up to the card crosses those above, and one of them takes the card only if the pointer stays on it.
  const pointAt = (target: EventTarget | null) => {
    clearTimeout(aiming.current)
    const label = prLabelOf(target, labelEl.current)
    if (shown && label && aimedFrom.current && isAbove(label, aimedFrom.current)) aiming.current = setTimeout(() => aimAt({ target }), LEAVE_MS)
    else aimAt({ target })
  }
  const over = {
    'data-own-escape': shown ? '' : undefined,
    onPointerEnter: (event: PointerEvent) => void (event.pointerType !== 'touch' && stay()),
    onPointerLeave: (event: PointerEvent) => void (event.pointerType !== 'touch' && leave()),
    onFocus: stay,
    onBlur: leave,
    onKeyDown: (event: KeyboardEvent) => void (event.key === 'Escape' && shown && (event.stopPropagation(), setOpen(false))),
  }
  const words = now.step.split('\n')[1] ?? ''
  // One repo waits: the step's words press its step (Open PR), unless it cannot be pressed now (busy, or greyed with its hover saying why), which the card shows.
  const oneStep = labels.length === 0 && now.count === 1
  const pressStep = () => {
    const step = oneStep && rows ? waiting(rows)[0]?.querySelector<HTMLElement>('[data-next-step]') : undefined
    if (step && !step.matches(':disabled, [aria-disabled="true"]')) step.click()
    else stay()
  }
  const label = (
    <span
      ref={labelEl}
      data-next-step-label=""
      // No box of its own: each label is an item of the row, which goes on in its next lines.
      className="contents"
      {...over}
      // Its pointer over says where the pointer is, which entering it does not (React's enter is the label's own): a request's
      // checks have their own card, and the pointer or the keyboard on them shuts this one. Between two labels the card stays the last one's.
      onPointerEnter={undefined}
      onPointerOver={event => {
        if (event.pointerType === 'touch') return aimAt(event)
        if (hasOwnPress(event.target)) return leave()
        pointAt(event.target)
        stay()
      }}
      onFocus={event => {
        if (hasOwnPress(event.target)) return leave()
        aimAt(event)
        stay()
      }}
      onPointerDownCapture={event => {
        touched.current = event.pointerType === 'touch'
        tappedOpen.current = shown && prUrlOf(prLabelOf(event.target, labelEl.current)) === aim
        aimAt(event)
      }}
      // On a touch screen a label's first tap opens its card, where its link is again; the next one is the label's own. The step's words of one repo press at once.
      onClickCapture={event => {
        if (!touched.current || tappedOpen.current || !holds || oneStep || hasOwnPress(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        stay()
      }}
    >
      <PrLabels prs={prs} session={session} />
      {/* Drawn while the session works, with no request yet: its git host's module reads its requests there, and so finds one it opens. */}
      {(prs.length > 0 || session.working) && <ChatParts at="labels" session={session} />}
      {labels.length === 0 && now.count > 0 && (
        <button type="button" aria-label={`Next step: ${words}`} aria-expanded={oneStep ? undefined : shown} className={LABEL} onClick={pressStep}>
          {words}
        </button>
      )}
    </span>
  )
  const card = (
    <div
      ref={cardEl}
      role="group"
      aria-label="Next step"
      {...(shown ? { 'data-shown': '' } : {})}
      // On the box: its right and bottom edges, its corner, and its height while the box is one line; a taller box keeps a card of one line at its foot.
      // Under it, unseen, the gap down to the label is the card's too: the pointer crossing it has not left.
      className={cn(
        'absolute -right-px -bottom-px z-10 flex min-h-[min(calc(100%+2px),3rem)] w-[min(34rem,calc(100%+2px))] items-center gap-1 rounded-box border border-(--box-edge) bg-card py-0.5 pr-1 pl-3 shadow-(--box-shadow-lit) transition-opacity after:absolute after:inset-x-0 after:top-full after:h-3',
        shown ? 'opacity-100' : 'pointer-events-none invisible opacity-0',
      )}
      {...over}
    >
      {saying && (
        <span role="status" title={said.text} className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {said.text}
        </span>
      )}
      <div ref={setRows} className="min-w-0 flex-1" hidden={saying}>
        <WorkRowPlace.Provider value="line">
          <RowsOfSession session={session}>
            <WorkRows session={session} />
          </RowsOfSession>
        </WorkRowPlace.Provider>
      </div>
      {more > 0 && (
        <button type="button" className="flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 text-xs whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground" onClick={askActivity}>
          {`${more} more`}
          <ChevronRight className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  )
  return {
    label,
    card,
    refused: refused !== undefined && (
      <div className="mx-auto w-full max-w-3xl px-4 pt-2">
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 py-2 pr-1 pl-3 text-sm text-danger">
          <p className="min-w-0 flex-1 break-words whitespace-pre-line"><CodeWords text={refused} /></p>
          <button type="button" aria-label="Dismiss" className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground" onClick={forget}>
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>
    ),
  }
}
