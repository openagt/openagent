import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ChevronRight, X } from 'lucide-react'
import type { UiChatLabelsProps, UiWorkProps } from '../module/index.js'
import { askActivity } from '../lib/panes.js'
import { cn } from '../lib/utils.js'
import { usePressSaid, ViewsAt } from './Places.js'
import { WorkRowPlace } from './WorkRow.js'

// A session's next step, at its message box (his picks, 12-09). Its label stands at the right of the
// row under the box: the session's pull requests, as the modules draw them (`chat.labels`), or, with
// none, the step that waits by its press's words. Its card opens on the box itself, at the box's
// right edge, while the pointer or the keyboard is on the label or on the card, and at a tap of the
// label on a touch screen: the first of the session's repos with a step waiting, as its row in the
// Activity panel says it (the modules' `chat.work` rows), with that step's press, and "N more" when
// other repos wait too, which opens the Activity panel. Nothing waiting, no card: the labels are then
// what they are alone, links to their requests. A press that leaves nothing to press next (a merge,
// a pull request set to merge once its checks pass) leaves its words on the card, until the next
// step or the run's request moving on. Work the person discarded (its row's `setAside`) waits on
// nobody: the card leaves it out, and its steps stay in the Activity panel. Why a press was refused
// is not the card's to hide: it is said whole, above the box, until it is dismissed.

/** The rows of the card with a step waiting: a row whose next step is offered (`HandoffOffers`' press), and whose work the person did not discard. */
const waiting = (card: HTMLElement) => [...card.querySelectorAll<HTMLElement>('[data-work-row]:not([data-set-aside])')].filter(row => row.querySelector('[data-next-step]') !== null)

/** How long the card stays once the pointer has left it and its label: the time to cross from one to the other. */
const LEAVE_MS = 150

/** A label's look, as a pull request's (the git host's `RunPrLabels`). */
const LABEL = 'inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border px-2 text-xs text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'

export function useNextStep({ work, labels }: { work: UiWorkProps; labels: UiChatLabelsProps }): {
  /** At the right of the row under the box. */
  label: ReactNode
  /** Inside the box, which it lies on: drawn always, since the step is read from its rows, and seen while it is open. */
  card: ReactNode
  /** Above the box: why a press was refused. */
  refused: ReactNode
} {
  const [rows, setRows] = useState<HTMLDivElement | null>(null)
  // What the rows hold now: how many wait, and which step the first is, by its repo and its press's words.
  const [now, setNow] = useState<{ count: number; step: string }>({ count: 0, step: '' })
  const read = useCallback(() => {
    if (!rows) return
    const all = [...rows.querySelectorAll<HTMLElement>('[data-work-row]')]
    const ready = waiting(rows)
    const first = ready[0]
    // The card shows the first row with a step waiting, and no other.
    for (const row of all) row.hidden = row !== first
    const step = first ? `${first.getAttribute('aria-label') ?? ''}\n${first.querySelector('[data-next-step]')?.textContent ?? ''}` : ''
    setNow(was => (was.count === ready.length && was.step === step ? was : { count: ready.length, step }))
  }, [rows])
  useLayoutEffect(() => {
    read()
    if (typeof MutationObserver === 'undefined' || !rows) return
    // Read and drawn in one go: `read` hides the rows at once, so a card drawn a task later stood empty
    // between the two while the press's words were still to come.
    const observer = new MutationObserver(() => flushSync(read))
    observer.observe(rows, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-next-step', 'data-set-aside'] })
    return () => observer.disconnect()
  }, [read, rows])
  // What the last press said, while no step waits: once the run's request moves on it is old news.
  const { said, forget } = usePressSaid(work.projectId, work.agentId)
  const prState = work.pr?.state
  const prSeen = useRef(prState)
  useEffect(() => {
    if (prSeen.current !== prState) forget()
    prSeen.current = prState
  }, [prState, forget])
  const refused = said?.error === true ? said.text : undefined
  const saying = now.count === 0 && said !== undefined && refused === undefined
  const holds = now.count > 0 || saying
  const more = now.count - 1

  const [open, setOpen] = useState(false)
  const shown = open && holds
  const labelEl = useRef<HTMLSpanElement>(null)
  const cardEl = useRef<HTMLDivElement>(null)
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  const touched = useRef(false)
  const stay = useCallback(() => {
    clearTimeout(leaving.current)
    setOpen(true)
  }, [])
  const leave = useCallback(() => {
    clearTimeout(leaving.current)
    const close = () => {
      // Kept while a menu its press opened is open, and while the keyboard is in it.
      const active = document.activeElement
      const keyed = active instanceof HTMLElement && (cardEl.current?.contains(active) || labelEl.current?.contains(active)) && active.matches(':focus-visible')
      if (cardEl.current?.querySelector('[aria-expanded="true"]') || keyed) leaving.current = setTimeout(close, LEAVE_MS * 2)
      else setOpen(false)
    }
    leaving.current = setTimeout(close, LEAVE_MS)
  }, [])
  useEffect(() => () => clearTimeout(leaving.current), [])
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
  const over = {
    onPointerEnter: (event: PointerEvent) => void (event.pointerType !== 'touch' && stay()),
    onPointerLeave: (event: PointerEvent) => void (event.pointerType !== 'touch' && leave()),
    onFocus: stay,
    onBlur: leave,
    onKeyDown: (event: KeyboardEvent) => void (event.key === 'Escape' && shown && (event.stopPropagation(), setOpen(false))),
  }
  const words = now.step.split('\n')[1] ?? ''
  const label = (
    <span
      ref={labelEl}
      data-next-step-label=""
      className="flex shrink-0 items-center gap-1.5"
      {...over}
      onPointerDownCapture={event => void (touched.current = event.pointerType === 'touch')}
      // On a touch screen a label's first tap opens the card, where its link is again; the next one is the label's own.
      onClickCapture={event => {
        if (!touched.current || shown || !holds) return
        event.preventDefault()
        event.stopPropagation()
        stay()
      }}
    >
      {labels.prs.length > 0 ? (
        <ViewsAt place="chat.labels" projectId={labels.projectId} props={labels} label="session labels" />
      ) : (
        now.count > 0 && (
          <button type="button" aria-label={`Next step: ${words}`} aria-expanded={shown} className={LABEL} onClick={stay}>
            {words}
          </button>
        )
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
          <ViewsAt place="chat.work" projectId={work.projectId} props={work} label="session's work" />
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
          <p className="min-w-0 flex-1 break-words whitespace-pre-line">{refused}</p>
          <button type="button" aria-label="Dismiss" className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground" onClick={forget}>
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>
    ),
  }
}
