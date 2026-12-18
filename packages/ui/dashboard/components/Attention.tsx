import { useContext, useMemo, useState, type ReactNode } from 'react'
import { Check, CircleAlert, Info } from 'lucide-react'
import type { Attention } from '@openagt/hooks'
import type { UiActionResult } from '../module/index.js'
import { useMountedModules } from '../lib/use-modules.js'
import { useAttention } from '../lib/use-attention.js'
import { HostServicesContext, INERT_HOST_SERVICES } from '../lib/host-services.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { Button } from './ui/button.js'
import { NOTICE, NOTICE_MARK } from './ProjectErrorLines.js'
import { InlineMarkdown } from './Markdown.js'
import { useRunOffer, type Offered } from './Places.js'

// What needs the person (`app.attention`), as the shell's own chrome draws it: each item's words,
// what it is about, and the press that fixes it — one of the module's own actions
// (`attention.fix`), a page to open, or an entry of Settings. The shell says nothing of its own here. Where each kind is
// drawn: the onboarding card the `setup` items about this computer, the line above the message box
// those about the run it would start (`scope: 'run'`, asked with the picks), the lines under the
// launcher's box those about the project, and the Settings gear the notes that are an update
// (`update-notice.ts`).

/** A key an item is told apart by among a list's, as its module says it. */
export function attentionKey(item: Attention): string {
  return `${item.module}\n${item.id ?? `${item.scope}:${item.run ?? ''}`}`
}

/** What an item says after its words: what it is about, and what it adds. */
export function attentionDetail(item: Attention): string | undefined {
  const said = [item.title, item.detail].filter(Boolean).join(' · ')
  return said || undefined
}

/** What a fix is read off: an item that needs the person, or a warning of what agents reach. */
type Fixable = Pick<Attention, 'module' | 'id' | 'fix'>

/**
 * What fixes the items of a list: for each, what a press does (the module's action the item names,
 * its dialog opened or its run run; or the page or the Settings entry it names), or nothing for an item with no fix, or
 * whose action no module brings here. `overlay` is drawn where it outlives a menu that closed.
 * `onFixed` is told when a fix is done, so the list is asked again.
 */
export function useAttentionFixes(projectId: string | undefined, onFixed?: (result: UiActionResult) => void): { fixOf: (item: Fixable) => (() => void) | undefined; pending: boolean; overlay: ReactNode } {
  const services = useContext(HostServicesContext) ?? INERT_HOST_SERVICES
  const actions = useMountedModules().actions['attention.fix']
  const [item, setItem] = useState<string | undefined>()
  const on = useMemo(() => ({ ...(projectId !== undefined && projectId !== SESSIONS_ID ? { projectId } : {}), ...(item !== undefined ? { item } : {}) }), [projectId, item])
  const { press, pending, overlay } = useRunOffer<'attention.fix'>(on, (_offered, result: UiActionResult) => onFixed?.(result))
  const fixOf = (attention: Fixable): (() => void) | undefined => {
    const fix = attention.fix
    if (!fix) return undefined
    if ('settings' in fix) return () => services.openSettings(fix.settings)
    if ('href' in fix) {
      return () => {
        if (!fix.href.startsWith('/')) return void window.open(fix.href, '_blank', 'noreferrer')
        const [segment = '', ...path] = fix.href.slice(1).split('/')
        services.openPage(segment, path)
      }
    }
    const action = actions.find(each => each.module === attention.module && each.id === fix.action)
    if (!action) return undefined
    const offered: Offered<'attention.fix'> = { key: `${action.package}/${action.id}`, action, offer: {} }
    return () => {
      setItem(attention.id)
      press(offered)
    }
  }
  return { fixOf, pending: pending !== null, overlay }
}

/**
 * The `setup` items about the run a box would start (`scope: 'run'`), in the line above it: what
 * stops that run, as the modules say it for the picks made there, each with its fix, over the page.
 */
export function SetupItemsLine({ items, projectId, onFixed }: { items: readonly Attention[]; projectId?: string | undefined; onFixed?: () => void }) {
  const { fixOf, pending, overlay } = useAttentionFixes(projectId, onFixed)
  return (
    <>
      {items
        .filter(item => item.kind === 'setup' && item.scope === 'run')
        .map(item => {
          const fix = fixOf(item)
          const detail = attentionDetail(item)
          return (
            <div key={attentionKey(item)} role="alert" className="flex items-start gap-2 rounded-lg bg-[color-mix(in_oklab,var(--color-danger)_8%,var(--color-background))] px-3 py-2 text-foreground">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p className="text-sm font-medium">
                  <InlineMarkdown text={item.words} />
                </p>
                {detail !== undefined && (
                  <p className="mt-0.5 text-xs">
                    <InlineMarkdown text={detail} />
                  </p>
                )}
                {fix && item.fix && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-foreground max-md:[&_button]:h-11">
                    <Button size="sm" variant="outline" loading={pending} onClick={fix}>
                      {item.fix.label}
                    </Button>
                  </div>
                )}
              </div>
            </div>
          )
        })}
      {overlay}
    </>
  )
}

/**
 * The `setup` items about a project (`scope: 'project'`), under the box of its "New agent session"
 * page: each a quiet line of its own, with its fix and, when the fix failed, its words under it.
 */
export function ProjectItemsLine({ projectId }: { projectId: string }) {
  const [fixed, setFixed] = useState(0)
  const items = (useAttention(projectId, undefined, fixed) ?? []).filter(item => item.kind === 'setup' && item.scope === 'project')
  const [failed, setFailed] = useState<string | null>(null)
  // What a fix said it did ("Pulled: the folder is up to date."), said where its item was once the item is gone.
  const [done, setDone] = useState<string | null>(null)
  const { fixOf, pending, overlay } = useAttentionFixes(projectId, result => {
    setFailed(result.ok ? null : result.error)
    setDone(result.ok ? (result.said ?? 'Done.') : null)
    setFixed(n => n + 1)
  })
  if (items.length === 0) {
    return done === null ? null : (
      <section aria-label="Project">
        <p role="status" className={NOTICE}>
          <Check className={NOTICE_MARK} aria-hidden />
          <span className="min-w-0 flex-1">{done}</span>
        </p>
      </section>
    )
  }
  return (
    <>
      {items.map(item => {
        const fix = fixOf(item)
        const detail = attentionDetail(item)
        return (
          <section key={attentionKey(item)} aria-label="Project">
            <div className={NOTICE}>
              <Info className={NOTICE_MARK} aria-hidden />
              <span className="min-w-0 flex-1">
                <InlineMarkdown text={item.words} />
                {detail !== undefined && <> {detail}</>}
              </span>
              {fix && item.fix && (
                // A small grey press at the line's end; its hover is a shade of the words' colour, the theme's own hover being this grey.
                <Button size="sm" variant="ghost" className="-my-0.5 h-6 bg-muted text-xs text-foreground hover:bg-foreground/10" loading={pending} onClick={fix}>
                  {item.fix.label}
                </Button>
              )}
            </div>
            {failed !== null && (
              <p role="alert" className="mt-1 pl-6 text-xs whitespace-pre-wrap text-danger">
                {failed}
              </p>
            )}
          </section>
        )
      })}
      {overlay}
    </>
  )
}
