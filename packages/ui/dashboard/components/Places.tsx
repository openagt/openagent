import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import type { ActionPlace, ActionPlaces, ModuleHost, OptionPlace, UiActionResult, UiOffer, ViewPlace, ViewPlaces } from '../module/index.js'
import { moduleHost } from '../lib/module-host.js'
import { DEFAULT_ORDER, useMountedModules, type MountedAction, type MountedOption, type MountedView } from '../lib/use-modules.js'
import { HostServicesContext, INERT_HOST_SERVICES } from '../lib/host-services.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { ModuleSlot } from './ModulePageView.js'
import { ConfirmDialog } from './ui/confirm-dialog.js'
import { DropdownMenuItem } from './ui/dropdown-menu.js'

// How the places modules fill that are not pages of their own are drawn (#2394), the shell's and those a
// package declares: the views and the options at a place, and the actions of the menus. Each piece is drawn in its module's slot, with its module's host; a place
// names no module.

/** What a module brings is on where a place is drawn: in the project `projectId`, in a session with no project ({@link SESSIONS_ID}), or, `undefined`, wherever it is on (a profile's editor, for any project). */
export function onIn(of: { projects: readonly string[]; sessions?: true; computer?: true }, projectId: string | undefined): boolean {
  if (of.computer) return true
  if (projectId === undefined) return of.projects.length > 0 || of.sessions === true
  return projectId === SESSIONS_ID ? of.sessions === true : of.projects.includes(projectId)
}

/** What fills a place no module fills: one list, so a place drawn again reads the same. */
const NOTHING: readonly never[] = []

/** The views at `place` on where it is drawn ({@link onIn}), in the place's order. */
export function useViewsAt<P extends ViewPlace>(place: P, projectId: string | undefined): MountedView<P>[] {
  const views = (useMountedModules().views[place] ?? NOTHING) as MountedView<P>[]
  return useMemo(() => views.filter(view => onIn(view, projectId)), [views, projectId])
}

/** The options at `place` on where it is drawn ({@link onIn}), in the place's order, each with its module's host: what a shared menu calls them with. */
export function useOptionsAt<P extends OptionPlace>(place: P, projectId: string | undefined): { option: MountedOption<P>; host: ModuleHost }[] {
  const options = (useMountedModules().options[place] ?? NOTHING) as MountedOption<P>[]
  const services = useContext(HostServicesContext) ?? INERT_HOST_SERVICES
  return useMemo(() => options.filter(option => onIn(option, projectId)).map(option => ({ option, host: moduleHost({ ...services, package: option.package }) })), [options, projectId, services])
}

/** Each of `views`, in its module's slot, given `props`. */
export function Views<P extends ViewPlace>({ views, props, label }: { views: readonly MountedView<P>[]; props: ViewPlaces[P]['props']; /** Names a piece that failed: "pull request labels". */ label: string }) {
  return (
    <>
      {views.map(view => {
        const View = view.View as React.ComponentType<ViewPlaces[P]['props']>
        return (
          <ModuleSlot key={`${view.package}/${view.id}`} package={view.package} label={label}>
            <View {...props} />
          </ModuleSlot>
        )
      })}
    </>
  )
}

/** An action offered now, as a place draws it. */
export interface Offered<P extends ActionPlace> {
  key: string
  action: MountedAction<P>
  offer: UiOffer
}

/** What each place last offered for each `on`, for this page's life. */
const lastOffered = new Map<string, readonly unknown[]>()

/**
 * What the actions at `place` offer now for `on`, in the place's order (`rank`, else the action's
 * `order`): asked again whenever `on` or `again` changes, and after one of them ran. `null` until
 * the first answer. An action that says nothing of itself is offered as it is declared; one whose
 * question fails is not offered. What was last offered for the same `on` stands meanwhile: going
 * back to a session draws its next step at once rather than after the modules answer again.
 */
export function useOffers<P extends ActionPlace>(place: P, on: ActionPlaces[P] | null, projectId: string | undefined, again: unknown = 0): { offers: Offered<P>[] | null; reask: () => void } {
  const actions = ((useMountedModules().actions[place] ?? NOTHING) as MountedAction<P>[]).filter(action => onIn(action, projectId))
  const services = useContext(HostServicesContext) ?? INERT_HOST_SERVICES
  const [asked, setAsked] = useState(0)
  const onKey = JSON.stringify(on)
  const actionsKey = actions.map(action => `${action.package}/${action.id}`).join('\n')
  const known = `${place}\n${onKey}\n${actionsKey}`
  const [offers, setOffers] = useState<Offered<P>[] | null>(() => (lastOffered.get(known) as Offered<P>[] | undefined) ?? null)
  // Another `on`: what was last offered for it, until the modules answer.
  const [shownFor, setShownFor] = useState(known)
  if (shownFor !== known) {
    setShownFor(known)
    setOffers((lastOffered.get(known) as Offered<P>[] | undefined) ?? null)
  }
  useEffect(() => {
    if (on === null) return setOffers(null)
    let live = true
    void Promise.all(
      actions.map(async (action): Promise<Offered<P> | undefined> => {
        const host = moduleHost({ ...services, package: action.package })
        try {
          const offer = action.offer ? await action.offer(host as never, on as never) : {}
          return offer ? { key: `${action.package}/${action.id}`, action, offer } : undefined
        } catch {
          return undefined
        }
      }),
    ).then(answers => {
      if (!live) return
      const offered = answers.filter((answer): answer is Offered<P> => answer !== undefined)
      offered.sort((a, b) => (a.offer.rank ?? a.action.order ?? DEFAULT_ORDER) - (b.offer.rank ?? b.action.order ?? DEFAULT_ORDER) || a.action.package.localeCompare(b.action.package))
      lastOffered.set(known, offered)
      setOffers(offered)
    })
    return () => {
      live = false
    }
    // `on` by its value, the actions by their keys: a new object of the same thing asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onKey, actionsKey, services, asked, again])
  const reask = useCallback(() => setAsked(n => n + 1), [])
  return { offers, reask }
}

/**
 * Run an offered action: its link, its dialog, or its session, asked first when it asks to be. `overlay` is drawn where it outlives a menu that closed.
 * A question, a dialog and `pending` are those of the `on` they were pressed for: with another one shown (the browser's Back pressed
 * over the question), a yes would run on that one.
 */
export function useRunOffer<P extends ActionPlace>(on: ActionPlaces[P] | null, done: (offered: Offered<P>, result: UiActionResult) => void): { press: (offered: Offered<P>) => void; pending: string | null; overlay: ReactNode } {
  return useRunOfferOf(on, done)
}

/** {@link useRunOffer} where the press itself picks what it is on, as a fix's does its line: `press` is told it (`of`). */
export function useRunOfferOf<P extends ActionPlace>(on: ActionPlaces[P] | null, done: (offered: Offered<P>, result: UiActionResult) => void): { press: (offered: Offered<P>, of?: ActionPlaces[P] | null) => void; pending: string | null; overlay: ReactNode } {
  const services = useContext(HostServicesContext) ?? INERT_HOST_SERVICES
  const onKey = JSON.stringify(on)
  const [running, setRunning] = useState<{ key: string; onKey: string } | null>(null)
  const pending = running?.onKey === onKey ? running.key : null
  const [asked, setAsked] = useState<{ offered: Offered<P>; onKey: string } | null>(null)
  if (asked !== null && asked.onKey !== onKey) setAsked(null)
  const dialog = asked?.offered.action.Dialog ? asked.offered : null
  const confirming = dialog ? null : (asked?.offered ?? null)
  const run = async (offered: Offered<P>, of = on): Promise<UiActionResult> => {
    if (of === null || !offered.action.run) return { ok: true }
    const mine = { key: offered.key, onKey: JSON.stringify(of) }
    setRunning(mine)
    const host = moduleHost({ ...services, package: offered.action.package })
    const result: UiActionResult = await offered.action.run(host as never, of as never).catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : String(err) }))
    setRunning(was => (was === mine ? null : was))
    done(offered, result)
    return result
  }
  const press = (offered: Offered<P>, of = on) => {
    if (pending !== null || offered.offer.noteOnly) return
    if (offered.offer.href !== undefined) return void window.open(offered.offer.href, '_blank', 'noreferrer')
    if (offered.action.Dialog || offered.offer.confirm) return setAsked({ offered, onKey: JSON.stringify(of) })
    void run(offered, of)
  }
  const Dialog = dialog?.action.Dialog as React.ComponentType<{ on: ActionPlaces[P]; onDone(result?: UiActionResult): void }> | undefined
  const confirm = confirming?.offer.confirm
  const overlay = (
    <>
      {confirming && confirm && (
        <ConfirmDialog
          open
          onOpenChange={open => {
            if (!open) setAsked(null)
          }}
          title={confirm.title}
          body={confirm.description ?? ''}
          confirmLabel={confirm.confirmLabel}
          {...(confirming.action.busyLabel !== undefined ? { confirmBusyLabel: confirming.action.busyLabel } : {})}
          destructive={confirm.danger === true}
          // A refusal keeps the dialog open with its words.
          onConfirm={() => run(confirming)}
        />
      )}
      {dialog && Dialog && on !== null && (
        <ModuleSlot package={dialog.action.package} label={`${dialog.action.label} dialog`}>
          <Dialog
            on={on}
            onDone={result => {
              const offered = dialog
              setAsked(null)
              done(offered, result ?? { ok: true })
            }}
          />
        </ModuleSlot>
      )}
    </>
  )
  return { press, pending, overlay }
}

/**
 * The actions at a menu's place offered now: `items`, for the menu the caller draws, asked again
 * when `open` turns true; `overlay`, the dialogs and the confirmations they open, which the caller
 * draws beside the menu, so they outlive it once it closes.
 */
export function useMenuActions<P extends ActionPlace>(
  place: P,
  on: ActionPlaces[P] | null,
  projectId: string | undefined,
  open: boolean,
  onDone?: (result: UiActionResult) => void,
): { items: ReactNode; overlay: ReactNode; offered: number } {
  const [opened, setOpened] = useState(0)
  useEffect(() => {
    if (open) setOpened(n => n + 1)
  }, [open])
  const { offers, reask } = useOffers(place, on, projectId, opened)
  const { press, pending, overlay } = useRunOffer<P>(on, (_offered, result) => {
    reask()
    onDone?.(result)
  })
  const items = (offers ?? []).filter(offered => !offered.offer.noteOnly).map(offered => {
    const Icon = offered.action.icon
    const label = pending === offered.key && offered.action.busyLabel ? offered.action.busyLabel : (offered.offer.label ?? offered.action.label)
    return (
      <DropdownMenuItem key={offered.key} disabled={pending !== null} onClick={() => press(offered)} {...(offered.offer.title !== undefined ? { title: offered.offer.title } : {})} className={offered.offer.danger ? 'text-danger' : undefined}>
        {pending === offered.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : Icon ? <Icon className="h-3.5 w-3.5" aria-hidden /> : null}
        <span className="flex-1">{label}</span>
        {/* What it says beside it, at the item's right: a checkout's size on disk. */}
        {offered.offer.note !== undefined && <span className="ml-auto pl-3 text-xs text-muted-foreground">{offered.offer.note}</span>}
      </DropdownMenuItem>
    )
  })
  return { items, overlay, offered: items.length }
}
