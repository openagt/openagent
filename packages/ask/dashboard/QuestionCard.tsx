import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { Check } from 'lucide-react'
import { cn, InlineMarkdown, isMobileScreen, Markdown, MOD_KEY, overlayOpen, pressed, Radio, RadioGroup, typedInto, useAction, useKeptDraft, useModuleHost, useOpenAgentDown, type UiQuestion, type UiQuestionProps } from '@openagt/ui/module'
import { picksIn } from '../src/said.js'
import { sendAnswer, type Answer, type Answers } from './calls.js'

/** The pick that is no option: the person's own words, typed in the "Other" row. A number, which no option's id is, and which a kept draft keeps. */
const OTHER = 0

/** One question of the card: the one it was given, or one asked with it. */
type Asked = Omit<UiQuestion, 'id' | 'next'>

/** What a row picks: an option, by its id, or the person's own words. */
type RowValue = string | typeof OTHER

/** What is picked and typed in one question of the card. */
interface Draft {
  picked: RowValue | undefined
  /** Ticked where several may be picked. */
  checked: readonly string[]
  /** The words of the "Other" row. */
  other: string
  /** "Other" ticked beside options where several may be picked: its words go with them. */
  otherOn: boolean
}

/**
 * A question as it opens: its recommended option picked; where several may be picked, the options
 * checked by default ticked. One with neither opens with nothing picked: left alone, it is sent as
 * unanswered, never as an option the person did not pick (#3223).
 */
const draftOf = (question: Asked): Draft => ({
  picked: question.multi ? undefined : question.recommended,
  checked: question.multi ? question.options.filter(o => o.default).map(o => o.id) : [],
  other: '',
  otherOn: false,
})

/** A question as it was answered, read off what the agent was told; none, it was left unanswered. */
function draftSaid(question: Asked, said: string | undefined): Draft {
  const { picked, words } = said === undefined ? { picked: [] } : picksIn({ ...question, options: [...question.options] }, said)
  const own = words !== undefined
  return { picked: question.multi ? undefined : own ? OTHER : picked[0], checked: picked, other: words ?? '', otherOn: own }
}

/** Whether a question's row is picked, as the card shows it. */
function isOn(question: Asked, draft: Draft, value: RowValue): boolean {
  if (!question.multi) return draft.picked === value
  return value === OTHER ? draft.otherOn : draft.checked.includes(value)
}

/** The draft once a row is pressed: picked, or where several may be picked, ticked or not. */
function pickIn(question: Asked, draft: Draft, value: RowValue): Draft {
  if (!question.multi) return { ...draft, picked: value }
  if (value === OTHER) return { ...draft, otherOn: !draft.otherOn }
  return { ...draft, checked: draft.checked.includes(value) ? draft.checked.filter(id => id !== value) : [...draft.checked, value] }
}

/** What the answer being given to a session's question is kept under in this browser. */
const draftKey = (sessionId: string, question: string): string => `question:${sessionId}:${question}`

/** What a question's draft answers it, where it is answered. */
function answerOf(question: Asked, draft: Draft): Answer {
  const words = draft.other.trim()
  if (question.multi) return draft.otherOn ? { picked: [...draft.checked], words } : { picked: [...draft.checked] }
  return draft.picked === OTHER ? { words } : draft.picked !== undefined ? { picked: draft.picked } : {}
}

/** Whether a question is answered: something is picked or ticked in it. */
const isAnswered = (question: Asked, draft: Draft): boolean => (question.multi ? draft.checked.length > 0 || draft.otherOn : draft.picked !== undefined)

/** Whether a question's "Other" is picked with nothing typed in it yet. */
const lacksWords = (question: Asked, draft: Draft): boolean => isOn(question, draft, OTHER) && draft.other.trim() === ''

/** What a row is told of its pick. */
interface RowProps {
  multi: boolean | undefined
  value: RowValue
  on: boolean
  disabled: boolean
  /** The question is answered: the row only shows whether it was picked. */
  locked: boolean
  onPick: () => void
}

// A pick's mark, as Claude Code on the web draws one: a ring, filled with a dot when picked; a box
// with a tick where several may be picked. It is the control: the group's radio, or a box of its own.
// In an answered question it is grey, picked or not, as a control that is off.
function Mark({ multi, value, on, disabled, locked, onPick, labelledBy, describedBy }: RowProps & { labelledBy: string; describedBy: string | undefined }) {
  const named = { 'aria-labelledby': labelledBy, 'aria-describedby': describedBy }
  const colour = locked ? (on ? 'border-transparent bg-foreground/35 text-background' : 'border-foreground/15 bg-foreground/5') : on ? 'border-focus bg-focus text-background' : 'border-foreground/20'
  const look = cn('flex size-5 shrink-0 items-center justify-center border outline-none', colour)
  return multi ? (
    <button type="button" role="checkbox" aria-checked={on} disabled={disabled} onClick={onPick} {...named} className={cn(look, 'rounded-sm')}>
      {on && <Check className="size-3.5" aria-hidden />}
    </button>
  ) : (
    <Radio.Root value={value} nativeButton render={<button type="button" {...named} className={cn(look, 'rounded-full')} />}>
      {on && <span className="size-2.5 rounded-full bg-background" aria-hidden />}
    </Radio.Root>
  )
}

// A choice's row: its mark and its words, in one label, so a press anywhere on the row picks it and
// a press on a link in its words opens the link instead. Rows are parted by a line, as Claude Code
// on the web parts them; none is filled but the one under the pointer, or the one the keyboard is
// on, which is filled a shade and never ringed. `children`: what the row holds under its words.
function Choice({ label, detail, recommended = false, children, ...row }: RowProps & { label: string; detail?: string | undefined; recommended?: boolean; children?: ReactNode }) {
  const id = useId()
  return (
    <li className={cn('flex flex-col border-t border-foreground/5 first:border-t-0 has-[>label>button:focus-visible]:bg-foreground/[0.05] dark:has-[>label>button:focus-visible]:bg-foreground/[0.09]', !row.disabled && 'hover:bg-foreground/[0.03] dark:hover:bg-foreground/[0.07]')}>
      <label className={cn('flex items-start gap-4 p-4', row.locked ? !row.on && 'text-muted-foreground' : row.disabled && 'opacity-60')}>
        <Mark {...row} labelledBy={`${id}-label`} describedBy={detail ? `${id}-detail` : undefined} />
        <span className="flex min-w-0 flex-1 flex-col gap-2 wrap-anywhere">
          <span id={`${id}-label`}>
            <InlineMarkdown text={label} />
            {/* A box of its own, which a screen reader reads as a word apart from the label. */}
            {recommended && <span className="ml-2 inline-block text-muted-foreground">Recommended</span>}
          </span>
          {detail && (
            <span id={`${id}-detail`} className="whitespace-pre-line text-muted-foreground">
              <InlineMarkdown text={detail} />
            </span>
          )}
        </span>
      </label>
      {children}
    </li>
  )
}

interface QuestionProps {
  question: Asked
  draft: Draft
  /** Its place among several questions, from 1; undefined for one asked alone. */
  number: number | undefined
  busy: boolean
  /** It is answered: shown as it was, to read only. */
  locked?: boolean
  /** Whether it takes the person's own words, in an "Other" row. */
  ownWords: boolean
  onChange?: (draft: Draft) => void
  /** Enter pressed in its "Other" field. */
  onEnter?: () => void
  /** The focus came into it. */
  onFocus?: () => void
  ref?: Ref<HTMLDivElement>
}

// One question: its title on a grey band, one row per option, and an "Other" row to answer in one's
// own words. One of several is numbered. One pick is a radio group, as WAI-ARIA's: one Tab stop, the
// arrow keys move the pick. Where several may be picked, each row is a box of its own.
function Question({ question, draft, number, busy, locked = false, ownWords, onChange, onEnter, onFocus, ref }: QuestionProps) {
  const titleId = useId()
  const otherInput = useRef<HTMLInputElement>(null)
  const { multi } = question
  const otherPicked = isOn(question, draft, OTHER)
  const pick = (value: RowValue) => onChange?.(pickIn(question, draft, value))
  // "Other" picked: its field takes the keys at once, as Claude Code's does.
  useEffect(() => {
    if (otherPicked) otherInput.current?.focus()
  }, [otherPicked])

  const row = (value: RowValue): RowProps => ({ multi, value, on: isOn(question, draft, value), disabled: busy || locked, locked, onPick: () => pick(value) })
  const rows = (
    <>
      {question.options.map(o => (
        <Choice key={o.id} {...row(o.id)} label={o.label} detail={o.detail} recommended={o.id === question.recommended} />
      ))}
      {ownWords && (
        <Choice {...row(OTHER)} label="Other">
          {otherPicked && locked && (
            <p className="mx-4 mb-4 ml-13 wrap-anywhere whitespace-pre-line">
              <Markdown text={draft.other} look="inline" typed />
            </p>
          )}
          {otherPicked && !locked && (
            <input
              ref={otherInput}
              value={draft.other}
              disabled={busy}
              onChange={e => onChange?.({ ...draft, other: e.target.value })}
              onKeyDown={e => {
                // An Enter pressed to compose a character takes the word the keyboard proposes, and answers nothing.
                if (e.key !== 'Enter' || e.nativeEvent.isComposing || pressed(e, 'answer')) return
                e.preventDefault()
                onEnter?.()
              }}
              name="own-answer"
              placeholder="Type your own answer here"
              aria-label="Your own answer"
              className="mx-4 mb-4 ml-13 rounded-md border border-border bg-transparent px-3 py-1.5 outline-none placeholder:text-muted-foreground focus:border-primary"
            />
          )}
        </Choice>
      )}
    </>
  )
  return (
    <div ref={ref} onFocus={onFocus} className="flex flex-col">
      <h2 id={titleId} className="bg-foreground/5 px-4 py-3 font-normal wrap-anywhere whitespace-pre-line">
        {number !== undefined && <span className="mr-1.5 text-muted-foreground">{number}.</span>}
        <InlineMarkdown text={question.title} />
      </h2>
      {multi ? (
        <ul aria-labelledby={titleId} className="flex flex-col">
          {rows}
        </ul>
      ) : (
        <RadioGroup render={<ul />} aria-labelledby={titleId} value={draft.picked ?? null} onValueChange={value => pick(value as RowValue)} disabled={busy || locked} className="flex flex-col gap-0">
          {rows}
        </RadioGroup>
      )}
    </div>
  )
}

/** Puts the keys in a question, on its pick, without drawing it as focused until a key is pressed. */
const focusPick = (question: HTMLElement | null | undefined) =>
  question?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], [role="radio"][tabindex="0"], [role="checkbox"]')?.focus({ preventScroll: true, focusVisible: false })

// Lined up with the chat's text on the left, and no wider than 560: a card in the conversation, not a panel across it.
const CARD = 'flex w-full max-w-140 flex-col overflow-clip rounded-lg font-sans text-sm ring-1 ring-border'

/** A question's card, or once it is answered, the same card to read only. */
export function QuestionCard({ answered, ...props }: UiQuestionProps) {
  return answered === undefined ? <OpenCard {...props} /> : <AnsweredCard sessionId={props.sessionId} question={props.question} answered={answered} />
}

// The card once its questions are answered: as it was, in the grey of controls that are off (#3223),
// what was picked still marked and nothing to press but the links. A message sent instead takes
// nothing that was picked in the card, so nothing is marked then: the message under it is the answer.
function AnsweredCard({ sessionId, question: choice, answered }: { sessionId: string; question: UiQuestion; answered: NonNullable<UiQuestionProps['answered']> }) {
  const asked: Asked[] = [choice, ...(choice.next ?? [])]
  // Answered by a message, or on another device: what this browser kept of an answer goes.
  const [, , forget] = useKeptDraft(draftKey(sessionId, choice.id), {})
  useEffect(forget, [forget])
  return (
    <section role="group" aria-label={choice.title} className={CARD}>
      {asked.map((question, i) => (
        <Question key={i} question={question} draft={draftSaid(question, answered === 'message' ? undefined : answered[i])} number={asked.length > 1 ? i + 1 : undefined} busy={false} locked ownWords />
      ))}
    </section>
  )
}

// The question a session stopped on, in the chat under what the agent said, the way Claude Code on the
// web asks (ask's `ui.render` of kind `question`): a card with the title on a grey band, one row
// per option (a ring, its label, its description), an "Other" row to answer in one's own words,
// and Submit. The number keys pick, as before, with no number drawn. Every answer goes to the
// module's own server part, which says it to the session in the same sentence's shape, so the chat
// draws every answer as the question and what was said to it. The card goes the moment the answer is taken, and the chat shows it then: the agent's own line comes seconds
// later, once it is going again. A caller whose agent is not reached that way (a cloud session)
// gives `send`: the pick goes through it, and the card offers the options only. The chat mounts
// it with a key of the question's, so a question asked again starts fresh. `active` binds the keys.
// The questions the agent asked with it (`next`) are asked in the same card, one under the other,
// so all are read at once (#3223), and one Submit sends every answer. One left alone is sent as
// unanswered; to answer none, the person sends a message instead, as the message box says.
function OpenCard({ projectId, sessionId, question: choice, active = false, focused = false, onSaid, focusNext, send }: Omit<UiQuestionProps, 'answered'>) {
  const host = useModuleHost()
  const { busy, error, run } = useAction()
  // OpenAgent is not answering: no answer can be sent, and what is picked and typed stays.
  const down = useOpenAgentDown()
  // Sent and accepted by OpenAgent: the card goes, and the chat shows the answer. A refusal is
  // shown in OpenAgent's own words, and the controls come back.
  const [sent, setSent] = useState(false)
  const asked: Asked[] = [choice, ...(choice.next ?? [])]
  const several = asked.length > 1
  // Kept in this browser until it is sent, as the message box keeps its words: a look at another session, or a page
  // that loads itself anew after an update, loses nothing picked or typed.
  const [{ drafts }, setKept, forget] = useKeptDraft(draftKey(sessionId, choice.id), { drafts: asked.map(draftOf) })
  // The question the number keys pick in: the one the person was in last, the first until then.
  const [at, setAt] = useState(0)
  const card = useRef<HTMLElement>(null)
  const questions = useRef<(HTMLDivElement | null)[]>([])

  // Refused, the keyboard goes back to where it was in the card, once the controls are on again: a field that is off loses it.
  const back = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (busy || error === null) return
    back.current?.focus()
    back.current = null
  }, [busy, error])

  const change = (i: number, draft: Draft) => {
    if (busy) return
    setAt(i)
    setKept(kept => ({ drafts: kept.drafts.map((each, j) => (j === i ? draft : each)) }))
  }

  // Taken, the card goes and the chat is told what the agent was sent, to show it at once. The
  // focus in the card goes on, read as it is pressed: the card's buttons are off while it sends.
  const deliver = (fn: () => Promise<unknown>) => {
    const handOn = card.current?.contains(document.activeElement) === true && !isMobileScreen()
    back.current = handOn && document.activeElement instanceof HTMLElement ? document.activeElement : null
    void run(fn, 'Could not send your answer — try again.').then(outcome => {
      if (!outcome.ok) return
      setSent(true)
      forget()
      const said = (outcome.value as { said?: unknown } | undefined)?.said
      if (typeof said === 'string') onSaid?.(said)
      if (handOn) focusNext?.()
    })
  }
  /** Say every question's answer, in one go. */
  const say = ([first, ...next]: Answer[]) => {
    const answers: Answers = several ? { ...first!, next } : first!
    deliver(() => sendAnswer(host, projectId, sessionId, choice.id, answers))
  }

  const wordless = asked.findIndex((question, i) => lacksWords(question, drafts[i]!))
  const unanswered = asked.flatMap((question, i) => (isAnswered(question, drafts[i]!) ? [] : [i + 1]))
  // "Other" needs its words. Of several questions one answer is enough; one asked alone takes nothing
  // ticked for an answer where several may be picked.
  const ready = wordless === -1 && (several ? unanswered.length < asked.length : choice.multi === true || unanswered.length === 0)
  const submit = () => {
    if (busy || down || !ready) return
    const answers = asked.map((question, i) => (several && unanswered.includes(i + 1) ? {} : answerOf(question, drafts[i]!)))
    const [first] = answers
    if (send && !several && first?.picked !== undefined) return deliver(() => send(first.picked!))
    say(answers)
  }
  // Enter in the "Other" field: on to the next question, and from the last one, Submit.
  const goOn = (i: number) => {
    const next = questions.current[i + 1]
    if (!next) return submit()
    next.scrollIntoView?.({ block: 'nearest' })
    focusPick(next)
  }

  // The latest of everything the key handler reads, so the handler is wired up once.
  const pickKey = (n: number): boolean => {
    const question = asked[at]!
    const value: RowValue | undefined = question.options[n - 1]?.id ?? (!send && n === question.options.length + 1 ? OTHER : undefined)
    if (value === undefined) return false
    change(at, pickIn(question, drafts[at]!, value))
    return true
  }
  const keys = useRef({ submit, pickKey })
  keys.current = { submit, pickKey }
  // A layout effect: its keys go as the card goes, so a key pressed the moment it is gone is not the card's.
  useLayoutEffect(() => {
    // Answered: the card is gone, and its keys with it.
    if (!active || sent) return
    const onKey = (e: KeyboardEvent) => {
      // Keys typed into a text field are that field's, except this card's own "Other" row.
      // So is one a field outside the card took: the message box sends on Ctrl+Enter, and is no field while it sends.
      if (e.defaultPrevented && !card.current?.contains(e.target as Node | null)) return
      // One pressed while a menu or a dialog is open over the page is that one's: a digit there picked an answer behind it.
      if (overlayOpen()) return
      if (pressed(e, 'answer')) {
        if (typedInto(e.target) && !card.current?.contains(e.target as Node | null)) return
        e.preventDefault()
        keys.current.submit()
        return
      }
      // Held down, it is one press: of several choices it would be ticked and unticked in turn.
      if (pressed(e, 'pick') && (e.repeat || keys.current.pickKey(Number(e.key)))) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, sent])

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
    if (focused && !isMobileScreen()) focusPick(card.current)
  }, [focused])

  if (sent) return null
  // One line in every state, so Submit never moves: what went wrong, that it is on its way, or which questions have no answer yet.
  const line = error ?? (busy ? 'Sending your answer…' : !several ? '' : wordless !== -1 ? `Type your answer to question ${wordless + 1}` : unanswered.length > 0 ? `Not answered: ${unanswered.join(', ')}` : '')
  return (
    <section ref={card} role="region" aria-label={choice.title} className={CARD}>
      {asked.map((question, i) => (
        <Question
          key={i}
          ref={el => void (questions.current[i] = el)}
          question={question}
          draft={drafts[i]!}
          number={several ? i + 1 : undefined}
          busy={busy}
          ownWords={!send}
          onChange={draft => change(i, draft)}
          onEnter={() => goOn(i)}
          onFocus={() => setAt(i)}
        />
      ))}
      <div className="flex items-center gap-2 border-t border-foreground/5 px-4 pt-3 pb-4">
        <span role={error ? 'alert' : busy ? 'status' : undefined} className={cn('min-w-0 flex-1 text-xs', error ? 'wrap-anywhere text-danger' : 'truncate text-muted-foreground')}>
          {line}
        </span>
        <button type="button" disabled={busy || down || !ready} onClick={submit} className="flex h-7 items-center gap-1.5 rounded-md bg-foreground px-3 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-60">
          Submit
          {active && (
            // The message box's rule for naming keys: none on a touch screen, none at a phone's width. While a text field
            // outside the card has Ctrl+Enter, the keys are dimmed and keep their place, so Submit stands still.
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
