import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn, isMobileScreen, Radio, RadioGroup, typedInto } from '@openagt/util-ui-elements'
import { MOD_KEY, pressed, useAction, useModuleHost, useOpenAgentDown, type UiQuestion, type UiQuestionProps } from '@openagt/ui/module'
import { sendAnswer, type Answer, type Answers } from './calls.js'

/** The pick that is no option: the person's own words, typed in the "Other" row. */
const OTHER = Symbol('other')

// A pick's mark, as Claude Code on the web draws one: a ring, filled with a dot when picked; a
// box with a tick where several may be picked. The whole row is the control, so the mark is only its picture.
function Mark({ on, multi }: { on: boolean; multi: boolean | undefined }) {
  return multi ? (
    <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-sm border', on ? 'border-focus bg-focus text-background' : 'border-foreground/20')} aria-hidden>
      {on && <Check className="size-3.5" />}
    </span>
  ) : (
    <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full', on ? 'bg-focus' : 'border border-foreground/20')} aria-hidden>
      {on && <span className="size-2.5 rounded-full bg-background" />}
    </span>
  )
}

/** One question of the card: the one it was given, or one asked with it. */
type Asked = Omit<UiQuestion, 'id' | 'next'>

/** What is picked and typed in one question of the card, and whether it was skipped. */
interface Draft {
  picked: string | typeof OTHER | undefined
  /** Ticked where several may be picked. */
  checked: Set<string>
  /** The words of the "Other" row. */
  other: string
  /** "Other" ticked beside options where several may be picked: its words go with them. */
  otherOn: boolean
  skipped: boolean
}

/**
 * A question as it opens: its recommended option picked, or its first; where several may be
 * picked, the options checked by default ticked.
 */
const draftOf = (question: Asked): Draft => ({
  picked: question.multi ? undefined : (question.recommended ?? question.options[0]?.id),
  checked: new Set(question.multi ? question.options.filter(o => o.default).map(o => o.id) : []),
  other: '',
  otherOn: false,
  skipped: false,
})

/** What a question's draft answers it. */
function answerOf(question: Asked, draft: Draft): Answer {
  const words = draft.other.trim()
  if (draft.skipped) return { skip: true }
  if (question.multi) return draft.otherOn ? { picked: [...draft.checked], words } : { picked: [...draft.checked] }
  return draft.picked === OTHER ? { words } : { picked: draft.picked ?? '' }
}

// A question's rows. One pick is a radio group, as WAI-ARIA's: one Tab stop, the arrow keys move
// the pick. Where several may be picked, each row is a box of its own.
function Choices({ multi, labelledBy, picked, onPick, disabled, children }: { multi: boolean | undefined; labelledBy: string; picked: string | typeof OTHER | undefined; onPick: (value: string | typeof OTHER) => void; disabled: boolean; children: ReactNode }) {
  return multi ? (
    <ul className="flex flex-col">{children}</ul>
  ) : (
    <RadioGroup render={<ul />} aria-labelledby={labelledBy} value={picked} onValueChange={value => onPick(value as string | typeof OTHER)} disabled={disabled} className="flex flex-col gap-0">
      {children}
    </RadioGroup>
  )
}

// A choice's row: the radio group's radio, or a box the row toggles. Rows are parted by a line, as
// Claude Code on the web parts them; none is filled but the one under the pointer, or the one the
// keyboard is on, which is filled a shade and never ringed.
// With `hoverOutside`, the row is filled under the pointer by what holds it: "Other" with its field, filled as one.
function Choice({ multi, value, on, disabled, onPick, hoverOutside, children }: { multi: boolean | undefined; value: string | typeof OTHER; on: boolean; disabled: boolean; onPick: () => void; hoverOutside?: boolean; children: ReactNode }) {
  const row = cn('flex w-full items-start gap-4 p-4 text-left outline-none focus-visible:bg-foreground/[0.05] dark:focus-visible:bg-foreground/[0.09] disabled:opacity-60', !hoverOutside && 'enabled:hover:bg-foreground/[0.03] dark:enabled:hover:bg-foreground/[0.07]')
  return multi ? (
    <button type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={onPick} className={row}>
      {children}
    </button>
  ) : (
    <Radio.Root value={value} nativeButton render={<button type="button" className={row} />}>
      {children}
    </Radio.Root>
  )
}

// The question a run stopped on, in the chat under what the agent said, the way Claude Code on the
// web asks (ask's `ui.render` of kind `question`): a card with the title on a grey band, one row
// per option (a ring, its label, its description), an "Other" row to answer in one's own words,
// and Skip / Submit. The number keys pick, as before, with no number drawn. Every answer goes to
// the module's own server part, which says it to the run in the same sentence's shape, so the chat
// draws every answer, a skip too, as the question and what was said to it. The card goes the
// moment the answer is taken, and the chat shows it then: the agent's own line comes seconds
// later, once it is going again. A caller whose agent is not reached that way (a cloud session)
// gives `send`: the pick goes through it, and the card offers the options only. The chat mounts
// it with a key of the question's, so a question asked again starts fresh. `active` binds the keys.
// The questions the agent asked with it (`next`) are asked in the same card, one at a time, as
// Claude Code on the web asks them: a pager "< 1 of 4 >" goes back and forth, keeping what is
// picked, Next goes on, and Submit on the last sends every answer at once.
export function QuestionCard({ projectId, agentId, question: choice, active = false, focused = false, onSaid, focusNext, send }: UiQuestionProps) {
  const host = useModuleHost()
  const { busy, error, run } = useAction()
  // OpenAgent is not answering: no answer can be sent, and what is picked and typed stays.
  const down = useOpenAgentDown()
  // Sent and accepted by the daemon: the card goes, and the chat shows the answer. A refusal is
  // shown in the daemon's own words, and the controls come back.
  const [sent, setSent] = useState(false)
  // Every question of the call, the one shown, and what is picked and typed in each: kept when
  // the pager goes back and forth, and sent only once Submit is pressed on the last.
  const asked: Asked[] = [choice, ...(choice.next ?? [])]
  const several = asked.length > 1
  const [at, setAt] = useState(0)
  const [drafts, setDrafts] = useState<Draft[]>(() => asked.map(draftOf))
  const current = asked[at] ?? choice
  const draft = drafts[at] ?? draftOf(current)
  const { picked, checked, other, otherOn } = draft
  // What is picked or typed in the question shown; changing it takes back a skip of it.
  const change = (patch: Partial<Draft>) => setDrafts(all => all.map((each, i) => (i === at ? { ...each, ...patch, skipped: false } : each)))
  const setPicked = (value: string | typeof OTHER | undefined) => change({ picked: value })
  const setOther = (value: string) => change({ other: value })
  const otherInput = useRef<HTMLInputElement>(null)
  const card = useRef<HTMLElement>(null)
  const titleId = useId()
  const words = other.trim()

  // Taken, the card goes and the chat is told what the agent was sent, to show it at once. The
  // focus in the card goes on, read as it is pressed: the card's buttons are off while it sends.
  const deliver = (fn: () => Promise<unknown>) => {
    const handOn = card.current?.contains(document.activeElement) === true && !isMobileScreen()
    void run(fn, 'Could not send your answer — try again.').then(outcome => {
      if (!outcome.ok) return
      setSent(true)
      const said = (outcome.value as { said?: unknown } | undefined)?.said
      if (typeof said === 'string') onSaid?.(said)
      if (handOn) focusNext?.()
    })
  }
  const say = (answer: Answers) => deliver(() => sendAnswer(host, projectId, agentId, choice.id, answer))
  const answer = (pick: string | string[]) => (send ? deliver(() => send(pick)) : say({ picked: pick }))

  // "Other" picked needs its words; everything else can always be sent. Of several questions, one
  // where several may be picked needs one ticked, or a skip, as Claude Code's card does.
  const otherPicked = current.multi ? otherOn : picked === OTHER
  const ready = (i: number): boolean => {
    const each = drafts[i]!
    if (each.skipped) return true
    const otherOf = asked[i]!.multi ? each.otherOn : each.picked === OTHER
    if (otherOf && each.other.trim() === '') return false
    return !several || !asked[i]!.multi || each.checked.size > 0 || each.otherOn
  }
  const last = at === asked.length - 1
  // Every question's answer, sent at once; one not ready yet is shown instead.
  const sendAll = (all: Draft[]) => {
    const unready = all.findIndex((_, i) => i !== at && !ready(i))
    if (unready !== -1) return setAt(unready)
    const [first, ...rest] = all.map((each, i) => answerOf(asked[i]!, each))
    say({ ...first!, next: rest })
  }
  const submit = () => {
    if (busy || down || !ready(at)) return
    if (several) return last ? sendAll(drafts) : setAt(at + 1)
    if (current.multi) {
      // Words in "Other" go with the checked options, as one answer: the agent reads both.
      if (otherOn) return say({ picked: [...checked], words })
      return answer([...checked])
    }
    if (picked === OTHER) return say({ words })
    if (picked !== undefined) answer(picked)
  }
  // Skip passes the question shown by; the last one's sends every answer.
  const skip = () => {
    if (busy || down) return
    if (!several) return say({ skip: true })
    const all = drafts.map((each, i) => (i === at ? { ...each, skipped: true } : each))
    setDrafts(all)
    if (last) sendAll(all)
    else setAt(at + 1)
  }
  const pickOther = () => {
    if (busy) return
    if (current.multi) change({ otherOn: !otherOn })
    else setPicked(OTHER)
  }
  const pick = (id: string) => {
    if (busy) return
    if (!current.multi) return setPicked(id)
    const next = new Set(checked)
    next.has(id) ? next.delete(id) : next.add(id)
    change({ checked: next })
  }

  // The latest of everything the key handler reads, so the handler is wired up once.
  const keys = useRef({ submit, pick, pickOther })
  keys.current = { submit, pick, pickOther }
  // A layout effect: its keys go as the card goes, so a key pressed the moment it is gone is not the card's.
  useLayoutEffect(() => {
    // Answered: the card is gone, and its keys with it.
    if (!active || sent) return
    const onKey = (e: KeyboardEvent) => {
      // Keys typed into a text field are that field's, except this card's own "Other" row.
      // So is one a field outside the card took: the message box sends on Ctrl+Enter, and is no field while it sends.
      if (e.defaultPrevented && !card.current?.contains(e.target as Node | null)) return
      if (pressed(e, 'answer')) {
        if (typedInto(e.target) && e.target !== otherInput.current) return
        e.preventDefault()
        keys.current.submit()
        return
      }
      if (!pressed(e, 'pick')) return
      const n = Number(e.key)
      const option = current.options[n - 1]
      if (option) keys.current.pick(option.id)
      else if (!send && n === current.options.length + 1) keys.current.pickOther()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, sent, current.options, send])

  // The focus is in a text field outside the card, which takes Ctrl+Enter for itself: the card's is dimmed then.
  const [keysElsewhere, setKeysElsewhere] = useState(false)
  useEffect(() => {
    const onFocus = () => setKeysElsewhere(typedInto(document.activeElement) && !card.current?.contains(document.activeElement))
    onFocus()
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onFocus)
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onFocus)
    }
  }, [])

  // The keys are on the picked option at once, but it is not drawn as focused until a key is pressed: the card opens as it reads.
  useEffect(() => {
    if (focused && !isMobileScreen()) card.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], [role="checkbox"]')?.focus({ preventScroll: true, focusVisible: false })
  }, [focused])

  // On to the next question: the keys go on in the card, on its pick.
  useEffect(() => {
    if (at > 0 && !isMobileScreen()) card.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], [role="checkbox"]')?.focus({ preventScroll: true, focusVisible: false })
  }, [at])

  // "Other" picked: its field takes the keys at once, as Claude Code's does.
  useEffect(() => {
    if (otherPicked) otherInput.current?.focus()
  }, [otherPicked])

  if (sent) return null
  return (
    // Lined up with the chat's text on the left, and no wider than 560: a card in the conversation, not a panel across it.
    <section ref={card} role="region" aria-label={current.title} className="flex w-full max-w-140 flex-col overflow-clip rounded-lg font-sans text-sm ring-1 ring-border">
      <div className="flex items-center gap-4 bg-foreground/5 px-4 py-3">
        <h2 id={titleId} className="min-w-0 flex-1 font-normal">{current.title}</h2>
        {/* Of several questions, the pager: back and forth between them, what is picked kept. */}
        {several && (
          <nav aria-label="Questions" className="flex shrink-0 items-center gap-1 text-muted-foreground">
            <button type="button" aria-label="Previous question" disabled={at === 0 || busy} onClick={() => setAt(at - 1)} className="rounded-sm p-0.5 enabled:hover:text-foreground disabled:opacity-40">
              <ChevronLeft className="size-4" />
            </button>
            <span>
              {at + 1} of {asked.length}
            </span>
            <button type="button" aria-label="Next question" disabled={last || busy} onClick={() => setAt(at + 1)} className="rounded-sm p-0.5 enabled:hover:text-foreground disabled:opacity-40">
              <ChevronRight className="size-4" />
            </button>
          </nav>
        )}
      </div>
      <Choices multi={current.multi} labelledBy={titleId} picked={picked} onPick={setPicked} disabled={busy}>
        {current.options.map(o => {
          const on = current.multi ? checked.has(o.id) : picked === o.id
          return (
            <li key={o.id} className="border-t border-foreground/5 first:border-t-0">
              <Choice multi={current.multi} value={o.id} on={on} disabled={busy} onPick={() => pick(o.id)}>
                <Mark on={on} multi={current.multi} />
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <span>
                    {o.label}
                    {/* A box of its own, which a screen reader reads as a word apart from the label. */}
                    {o.id === current.recommended && <span className="ml-2 inline-block text-muted-foreground">Recommended</span>}
                  </span>
                  {o.detail && <span className="text-muted-foreground">{o.detail}</span>}
                </span>
              </Choice>
            </li>
          )
        })}
        {!send && (
          <li className={cn('flex flex-col border-t border-foreground/5', otherPicked && !busy && 'hover:bg-foreground/[0.03] dark:hover:bg-foreground/[0.07]')}>
            <Choice multi={current.multi} value={OTHER} on={otherPicked} disabled={busy} onPick={pickOther} hoverOutside={otherPicked}>
              <Mark on={otherPicked} multi={current.multi} />
              <span className="min-w-0 flex-1">Other</span>
            </Choice>
            {otherPicked && (
              <input
                ref={otherInput}
                value={other}
                disabled={busy}
                onChange={e => setOther(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !pressed(e, 'answer')) submit()
                }}
                name="own-answer"
                placeholder="Type your own answer here"
                aria-label="Your own answer"
                className="mx-4 mb-4 ml-13 rounded-md border border-border bg-transparent px-3 py-1.5 outline-none placeholder:text-muted-foreground focus:border-primary"
              />
            )}
          </li>
        )}
      </Choices>
      <div className="flex items-center gap-2 px-4 pt-3 pb-4">
        {/* One line in every state, so the buttons never move: what went wrong, or that it is on its way. */}
        <span role={error ? 'alert' : busy ? 'status' : undefined} className={cn('min-w-0 flex-1 truncate text-xs', error ? 'text-danger' : 'text-muted-foreground')}>
          {error ?? (busy ? 'Sending your answer…' : '')}
        </span>
        {!send && (
          <button type="button" disabled={busy || down} onClick={skip} className="h-7 rounded-md bg-foreground/15 px-3 text-sm hover:bg-foreground/20 disabled:opacity-60">
            Skip
          </button>
        )}
        <button type="button" disabled={busy || down || !ready(at)} onClick={submit} className="flex h-7 items-center gap-1.5 rounded-md bg-foreground px-3 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-60">
          {several && !last ? 'Next' : 'Submit'}
          {active && (
            // The message box's rule for naming keys: none on a touch screen, none at a phone's width. While a text field
            // outside the card has Ctrl+Enter, the keys are dimmed and keep their place, so Submit and Skip stand still.
            <span className={cn('gap-0.5 transition-opacity pointer-coarse:hidden max-md:hidden md:not-pointer-coarse:flex', keysElsewhere && 'opacity-40')} aria-hidden>
              <kbd className="flex h-4.5 min-w-4.5 items-center justify-center rounded-sm border border-background/20 px-0.5 font-sans text-xs">{MOD_KEY}</kbd>
              <kbd className="flex h-4.5 min-w-4.5 items-center justify-center rounded-sm border border-background/20 px-0.5 font-sans text-xs">↵</kbd>
            </span>
          )}
        </button>
      </div>
    </section>
  )
}
