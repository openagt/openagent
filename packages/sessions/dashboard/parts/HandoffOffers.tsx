import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'
import { CodeWords,
  Button,
  ButtonGroup,
  ButtonGroupSeparator,
  buttonVariants,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  
  useOpenAgentDown,
} from '@openagt/ui/module'
import { useOffers, useRunOffer, type Offered } from '@openagt/ui/module/sessions'
import './places.js'
import { NOTE_CLASS, StepsInMenu, WorkRowPlace } from './WorkRow.js'

// The next step of a session's work (`chat.handoff`), as its row and the card on its message box show it.

/** How long a press done waits, busy, for the step after it before its button shows what is offered anyway. */
const SETTLE_MS = 10_000

/**
 * The places that show a repo's next step, by the session and the repo: the Activity panel's row and
 * the card on the message box show the same one, and a press in one changes what the other offers.
 */
const stepShown = new Map<string, Set<() => void>>()

/**
 * What the last press on a session's bar said, by the session (`<project>\n<session>`): the line above
 * the message box says it where the bar was once the press leaves nothing to press ("Merged into
 * main.", "PR #4 merges when its checks pass."), as the row that said it may be gone.
 */
const pressSaid = new Map<string, { text: string; error: boolean }>()
const pressSaidHeard = new Set<() => void>()
const sessionOf = (projectId: string, sessionId: string) => `${projectId}\n${sessionId}`

function setPressSaid(session: string, said: { text: string; error: boolean } | undefined): void {
  if (said === undefined) {
    if (!pressSaid.delete(session)) return
  } else pressSaid.set(session, said)
  for (const heard of pressSaidHeard) heard()
}

/** What the last press on the session's bar said, until it is taken back (`forget`). */
export function usePressSaid(projectId: string, sessionId: string): { said: { text: string; error: boolean } | undefined; forget: () => void } {
  const session = sessionOf(projectId, sessionId)
  const said = useSyncExternalStore(
    useCallback((heard: () => void) => {
      pressSaidHeard.add(heard)
      return () => void pressSaidHeard.delete(heard)
    }, []),
    () => pressSaid.get(session),
  )
  return { said, forget: useCallback(() => setPressSaid(session, undefined), [session]) }
}

/** The row's press, as Claude Code's Create PR: grey, 24 high, its words at 13px. Busy, it stays focusable. */
const NEXT_STEP_CLASS = 'h-6 rounded-md bg-foreground/10 text-xs font-normal hover:bg-foreground/15 aria-disabled:pointer-events-none aria-disabled:opacity-50'

/**
 * The next step of an ended session's work, in the bar above its message box (`chat.handoff`): what
 * the modules offer now for the session's checkout, for one of its copies (`repo`), or for one of the
 * pull requests it opened before its last (`pr`, by its number). The words they
 * say beside it first, then the first press; its arrow lists them all, the first too, as Claude
 * Code's Create PR does, a line above the first that loses something; what the last press did
 * is said until the work moves on. In the Activity panel's one-line rows the words beside the press
 * are its hover instead. Asked again when `again` changes (the session's work moved).
 */
export function HandoffOffers({ projectId, sessionId, repo, pr, again }: { projectId: string; sessionId: string; repo?: string | undefined; pr?: number | undefined; again?: unknown }) {
  const on = useMemo(() => ({ projectId, sessionId, ...(repo !== undefined ? { repo } : {}), ...(pr !== undefined ? { pr } : {}) }), [projectId, sessionId, repo, pr])
  const { offers, reask } = useOffers('chat.handoff', on, projectId, again)
  const [said, setSaid] = useState<{ text: string; error: boolean } | null>(null)
  useEffect(() => setSaid(null), [sessionId, repo, pr])
  // What a press did is said until the work moves on; why it was refused, until the person dismisses it or presses again.
  useEffect(() => setSaid(was => (was?.error ? was : null)), [again])
  // Every place showing this repo's step, or this request's, asks again after a press in any of them.
  const shownAs = `${projectId}\n${sessionId}\n${repo ?? ''}\n${pr ?? ''}`
  useEffect(() => {
    const places = stepShown.get(shownAs) ?? new Set<() => void>()
    stepShown.set(shownAs, places)
    places.add(reask)
    return () => {
      places.delete(reask)
      if (places.size === 0) stepShown.delete(shownAs)
    }
  }, [shownAs, reask])
  // A press done stays busy until the step after it is known: its button never goes back to its old words meanwhile.
  const [settling, setSettling] = useState<string | null>(null)
  useEffect(() => setSettling(null), [offers])
  useEffect(() => {
    if (settling === null) return
    const timer = setTimeout(() => setSettling(null), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [settling])
  // The step shown now: a press done after another session was opened says nothing on that one's step.
  const shownNow = useRef(shownAs)
  shownNow.current = shownAs
  const { press, pending: running, overlay } = useRunOffer<'chat.handoff'>(on, (offered, result) => {
    const said = result.ok ? (result.said !== undefined ? { text: result.said, error: false } : null) : { text: result.error, error: true }
    setPressSaid(sessionOf(projectId, sessionId), said ?? undefined)
    if (shownNow.current === shownAs) {
      setSaid(said)
      setSettling(offered.key)
    }
    for (const again of stepShown.get(shownAs) ?? []) again()
  })
  const pending = running ?? settling
  const down = useOpenAgentDown()
  const place = useContext(WorkRowPlace)
  const inPanel = place === 'activity'
  const offered = offers ?? []
  const notes = offered.filter(each => each.offer.note !== undefined)
  const [first, ...more] = offered.filter(each => !each.offer.noteOnly)
  // In the panel, what the bar says beside the press is its hover, after its own.
  const hover = [first?.offer.title, ...(inPanel ? notes.map(each => each.offer.note) : [])].filter(Boolean).join('\n') || undefined
  const labelOf = (each: Offered<'chat.handoff'>) => (pending === each.key && each.action.busyLabel ? each.action.busyLabel : (each.offer.label ?? each.action.label))
  // Busy on a choice under the arrow, the button says that choice's work: "Closing PR…".
  const busy = pending !== null ? offered.find(each => each.key === pending) : undefined
  const step = { disabled: down, 'aria-disabled': pending !== null || undefined }
  // On a row whose steps are its menu (`StepsInMenu`): no press, its chevron alone, whose menu lists them, the next one first.
  const inMenu = useContext(StepsInMenu) && inPanel
  const firstPress = first && !inMenu && (
    <Button
      size="sm"
      variant="ghost"
      className={cn(NEXT_STEP_CLASS, 'min-w-18 justify-center px-3', first.offer.danger && 'text-danger', first.offer.disabled && 'cursor-not-allowed aria-disabled:pointer-events-auto hover:bg-foreground/10')}
      data-next-step
      {...step}
      {...(first.offer.disabled ? { 'aria-disabled': true } : {})}
      {...(hover !== undefined ? { title: hover } : {})}
      onClick={() => !first.offer.disabled && press(first)}
    >
      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
      {busy?.action.busyLabel ?? labelOf(first)}
    </Button>
  )
  const choices = first ? [first, ...more] : []
  const menu = (trigger: ReactNode) => (
    <DropdownMenu>
      {trigger}
      <DropdownMenuContent align="end" className="min-w-[10rem]">
        {/* In the menu alone, what is said with no press of its own comes first: "PR #7 merges when its checks pass." */}
        {inMenu &&
          offered
            .filter(each => each.offer.noteOnly && each.offer.note !== undefined)
            .map(each => (
              <p key={`${each.key}:note`} className="max-w-64 px-2 py-1.5 text-xs text-muted-foreground">
                {each.offer.note}
              </p>
            ))}
        {choices.map((each, at) => {
          const Icon = each.action.icon
          return (
            <Fragment key={each.key}>
              {each.offer.danger && at > 0 && !choices[at - 1]!.offer.danger && <DropdownMenuSeparator />}
              <DropdownMenuItem onClick={() => press(each)} disabled={each.offer.disabled === true} className={each.offer.danger ? 'text-danger' : undefined} {...(each.offer.title !== undefined ? { title: each.offer.title } : {})}>
                {pending === each.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : Icon && <Icon className="h-3.5 w-3.5" aria-hidden />}
                <span className="flex-1">{labelOf(each)}</span>
                {/* In the menu alone, what it says beside it, at the item's right: "merges as @octo". */}
                {inMenu && !each.offer.noteOnly && each.offer.note !== undefined && <span className="ml-auto pl-3 text-xs text-muted-foreground">{each.offer.note}</span>}
              </DropdownMenuItem>
            </Fragment>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <>
      {/* Why a press was refused, whole: on the message box's card it is said above the box instead (`NextStep`). */}
      {said && !(said.error && place === 'line') && !(inMenu && !said.error) && (
        <span role={said.error ? 'alert' : 'status'} title={said.text} className={cn('text-xs', said.error ? 'min-w-0 break-words whitespace-pre-line text-danger' : cn(NOTE_CLASS, 'text-muted-foreground'))}>
          <CodeWords text={said.text} />
        </span>
      )}
      {!said &&
        !inPanel &&
        notes.map(each => (
          <span key={`${each.key}:note`} className={cn(NOTE_CLASS, 'text-xs text-muted-foreground')} {...(each.offer.title !== undefined ? { title: each.offer.title } : {})}>
            {each.offer.note}
          </span>
        ))}
      {first &&
        (inMenu ? (
          menu(
            <DropdownMenuTrigger
              type="button"
              aria-label={`Next steps: ${labelOf(first)}`}
              title={`${labelOf(first)}${choices.length > 1 ? ', and more' : ''}`}
              data-next-step
              {...step}
              className={cn(buttonVariants({ size: 'sm', variant: 'ghost' }), NEXT_STEP_CLASS, 'px-1 data-[popup-open]:bg-foreground/15')}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden />}
            </DropdownMenuTrigger>,
          )
        ) : (
          <ButtonGroup>
            {/* One that cannot be pressed now is greyed and takes no press, its hover still saying why: Merge PR while the request conflicts. */}
            {firstPress}
            {more.length > 0 && (
              <>
                {/* A filled pair's halves apart by a line of the page under them, as shadcn's group of filled buttons: the border's colour on the fill was all but unseen (his report, 2026-11-26). */}
                <ButtonGroupSeparator className="bg-background opacity-100" />
                {menu(
                  <DropdownMenuTrigger type="button" aria-label="Other choices" {...step} className={cn(buttonVariants({ size: 'sm', variant: 'ghost' }), NEXT_STEP_CLASS, 'px-1 data-[popup-open]:bg-foreground/15')}>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </DropdownMenuTrigger>,
                )}
              </>
            )}
          </ButtonGroup>
        ))}
      {overlay}
    </>
  )
}
