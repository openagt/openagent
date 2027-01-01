import { useContext, useMemo, useState, type ReactNode } from 'react'
import { Check, Info } from 'lucide-react'
import type { Attention } from '../../src/index.js'
import { CodeWords } from './Logins.js'
import type { UiActionResult } from '../module/index.js'
import { useMountedModules } from '../lib/use-modules.js'
import { useAttention } from '../lib/use-attention.js'
import { HostServicesContext, INERT_HOST_SERVICES } from '../lib/host-services.js'
import { SESSIONS_ID } from '../../src/project-address.js'
import { Button, ButtonLink, type ButtonProps } from './ui/button.js'
import { cardSurface } from './ui/card.js'
import { STEP_ROW, StepNumber } from './ui/panel.js'
import { NOTICE, NOTICE_MARK } from './ProjectErrorLines.js'
import { InlineMarkdown } from './Markdown.js'
import { useRunOfferOf, type Offered } from './Places.js'

// What needs the person (`ui.attention`), as the shell's own chrome draws it: each item's words,
// what it is about, and the press that fixes it — one of the module's own actions
// (`attention.fix`), a page to open, or an entry of Settings. The shell says nothing of its own here. Where each kind is
// drawn: the onboarding card the `setup` items about this computer, the steps above the message box
// those about the session it would start (`scope: 'session'`, asked with the picks), the lines under the
// launcher's box those about the project, and the Settings gear the notes that are an update
// (`update-notice.ts`).

/** A key an item is told apart by among a list's, as its module says it. */
export function attentionKey(item: Attention): string {
  return `${item.module}\n${item.id ?? `${item.scope}:${item.session ?? ''}`}`
}

/** What an item says after its words: what it is about, and what it adds. */
export function attentionDetail(item: Attention): string | undefined {
  const said = [item.title, item.detail].filter(Boolean).join(' · ')
  return said || undefined
}

/** What a fix is read off: an item that needs the person, or a warning of what agents reach. */
type Fixable = Pick<Attention, 'module' | 'id' | 'fix'>

/** What a fix is told it is on: the project, unless the page is of no one's, and the item. */
const fixedOn = (projectId: string | undefined, item: string | undefined) => ({ ...(projectId !== undefined && projectId !== SESSIONS_ID ? { projectId } : {}), ...(item !== undefined ? { item } : {}) })

/**
 * What fixes the items of a list: for each, what a press does (the module's action the item names,
 * its dialog opened or its session run; or the page or the Settings entry it names), or nothing for an item with no fix, or
 * whose action no module brings here; and the address of a fix that goes to a page or a Settings entry, so its press is
 * a link (`FixPress`). `overlay` is drawn where it outlives a menu that closed.
 * `onFixed` is told when a fix is done, so the list is asked again.
 */
export function useAttentionFixes(
  projectId: string | undefined,
  onFixed?: (result: UiActionResult) => void,
): { fixOf: (item: Fixable) => (() => void) | undefined; hrefOf: (item: Fixable) => string | undefined; pending: boolean; overlay: ReactNode } {
  const services = useContext(HostServicesContext) ?? INERT_HOST_SERVICES
  const actions = useMountedModules().actions['attention.fix']
  const [item, setItem] = useState<string | undefined>()
  const on = useMemo(() => fixedOn(projectId, item), [projectId, item])
  const { press, pending, overlay } = useRunOfferOf<'attention.fix'>(on, (_offered, result: UiActionResult) => onFixed?.(result))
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
      press(offered, fixedOn(projectId, attention.id))
    }
  }
  const hrefOf = (attention: Fixable): string | undefined => {
    const fix = attention.fix
    if (!fix) return undefined
    if ('settings' in fix) return services.settingsHref(fix.settings)
    if ('href' in fix) {
      if (!fix.href.startsWith('/')) return fix.href
      const [segment = '', ...path] = fix.href.slice(1).split('/')
      return services.pageHref(segment, path)
    }
    return undefined
  }
  return { fixOf, hrefOf, pending: pending !== null, overlay }
}

/**
 * A fix's press, drawn as a Button: a link where the fix goes to a page or a Settings entry (`href`, from `hrefOf`),
 * so the pointer shows where and a Ctrl+click opens it in a new tab, another site's in a tab of its own; else a button.
 */
export function FixPress({ fix, href, loading, ...look }: { fix: () => void; href: string | undefined; loading: boolean } & Pick<ButtonProps, 'variant' | 'size' | 'className' | 'children'>) {
  if (href === undefined) return <Button {...look} loading={loading} onClick={fix} />
  return href.startsWith('/') ? <ButtonLink {...look} href={href} onGo={fix} /> : <ButtonLink {...look} href={href} target="_blank" rel="noreferrer" />
}

/**
 * The `setup` items about the session a box would start (`scope: 'session'`), over the page above it: what
 * stops that session, as the modules say it for the picks made there, said as the steps to take before
 * it starts, numbered in one card as the Overview's "Set up OpenAgent" steps are (his pick A,
 * 2026-12-18): not as errors. Each with its fix, the first step's the page's main press.
 */
export function SessionSetupSteps({ items, projectId, onFixed }: { items: readonly Attention[]; projectId?: string | undefined; onFixed?: () => void }) {
  const { fixOf, hrefOf, pending, overlay } = useAttentionFixes(projectId, onFixed)
  const steps = items.filter(item => item.kind === 'setup' && item.scope === 'session')
  if (steps.length === 0) return overlay
  const said = `${steps.length} ${steps.length === 1 ? 'step' : 'steps'} to start a session`
  return (
    <>
      <section aria-label={said} className={cardSurface}>
        <p aria-hidden className="px-4 pt-3 text-xs font-medium text-muted-foreground">
          {said}
        </p>
        <ol>
          {steps.map((item, at) => {
            const fix = fixOf(item)
            const detail = attentionDetail(item)
            return (
              <li key={attentionKey(item)} className={STEP_ROW}>
                <StepNumber at={at} current={at === 0} />
                {/* The press goes under the words until it fits whole beside them with the words 16rem wide or more. */}
                <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-2 [overflow-wrap:anywhere]">
                  <div className="min-w-0 flex-[1_1_16rem] space-y-0.5">
                    <p className="text-sm font-medium">
                      <InlineMarkdown text={item.words} />
                    </p>
                    {detail !== undefined && (
                      <p className="text-xs text-muted-foreground">
                        <InlineMarkdown text={detail} />
                      </p>
                    )}
                  </div>
                  {/* Its press is a finger's 44 on a phone, as every press there is. */}
                  {fix && item.fix && (
                    <div className="flex max-w-full shrink-0 self-center max-md:[&_a]:h-11 max-md:[&_button]:h-11">
                      <FixPress size="sm" variant={at === 0 ? 'default' : 'outline'} loading={pending} fix={fix} href={hrefOf(item)}>
                        {item.fix.label}
                      </FixPress>
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      </section>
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
  const { fixOf, hrefOf, pending, overlay } = useAttentionFixes(projectId, result => {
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
                {detail !== undefined && <> <InlineMarkdown text={detail} /></>}
              </span>
              {fix && item.fix && (
                // A small grey press at the line's end; its hover is a shade of the words' colour, the theme's own hover being this grey.
                <FixPress size="sm" variant="ghost" className="-my-0.5 h-6 bg-muted text-xs text-foreground hover:bg-foreground/10" loading={pending} fix={fix} href={hrefOf(item)}>
                  {item.fix.label}
                </FixPress>
              )}
            </div>
            {failed !== null && (
              <p role="alert" className="mt-1 pl-6 text-xs whitespace-pre-wrap text-danger">
                <CodeWords text={failed} />
              </p>
            )}
          </section>
        )
      })}
      {overlay}
    </>
  )
}
