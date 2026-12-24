import { useEffect } from 'react'
import { ShieldAlert } from 'lucide-react'
import { inPlace } from '@openagt/util-ui-elements'
import { InlineMarkdown, TopStrip, useAttentionFixes, useModuleHost } from '@openagt/ui/module'
import type { UiBannerProps } from '@openagt/hooks/ui'
import { useBarWarnings } from './warnings.js'

/**
 * The red bar on every page while a warning is critical: agents reach an account of the person's,
 * or run where they reach their files. Nothing closes it: it goes once what it says is no longer
 * so. Its press opens Settings › Safe, which lists the warnings, or is the fix of the one that has words for
 * the bar of its own (`bar`).
 */
export function SafeBanner({ shown, pinned }: UiBannerProps) {
  const host = useModuleHost()
  const { fixOf, hrefOf, pending, overlay } = useAttentionFixes(undefined)
  const critical = (useBarWarnings()?.items ?? []).filter(warning => warning.critical)
  const showing = critical.length > 0
  useEffect(() => shown(showing), [shown, showing])
  if (!showing) return overlay
  const own = critical.find(warning => warning.bar !== undefined)
  const fix = own && fixOf({ ...own, module: 'safe' })
  const go = fix ?? (() => host.openSettings('safe'))
  const href = fix ? hrefOf({ ...own, module: 'safe' }) : host.settingsHref('safe')
  const said = fix && own.fix ? own.fix.label : 'See how to fix it'
  const press = 'relative shrink-0 rounded-sm font-medium underline underline-offset-2 outline-none after:absolute after:-inset-x-1 after:-inset-y-2 focus-visible:ring-2 focus-visible:ring-background'
  const words = own?.bar ?? (critical.length === 1 ? '**1 critical warning**: your agents can access your personal accounts.' : `**${critical.length} critical warnings**: your agents can access your personal accounts.`)
  return (
    <TopStrip role="alert" pinned={pinned}>
      <div className="flex h-full items-center gap-2 bg-danger px-4 text-sm text-background">
        <ShieldAlert className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 truncate" title={words.replaceAll('**', '')}>
          <InlineMarkdown text={words} />
        </span>
        {/* A link where it goes to a page (Settings › Safe, or the one its fix names): a Ctrl+click opens that in a new tab. */}
        {href !== undefined ? (
          <a href={href} {...(href.startsWith('/') ? { onClick: inPlace(go) } : { target: '_blank', rel: 'noreferrer' })} className={press}>
            {said}
          </a>
        ) : (
          <button type="button" disabled={pending} onClick={go} className={press}>
            {said}
          </button>
        )}
      </div>
      {overlay}
    </TopStrip>
  )
}
