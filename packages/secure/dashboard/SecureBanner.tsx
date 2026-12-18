import { useEffect } from 'react'
import { ShieldAlert } from 'lucide-react'
import { InlineMarkdown, TopStrip, useAttentionFixes, useModuleHost } from '@openagt/ui/module'
import type { UiBannerProps } from '@openagt/hooks/ui'
import { useWarnings } from './warnings.js'

/**
 * The red bar on every page while a warning is critical: agents reach an account of the person's,
 * or run where they reach their files. Nothing closes it: it goes once what it says is no longer
 * so. Its press opens the page that lists the warnings, or is the fix of the one that has words for
 * the bar of its own (`bar`).
 */
export function SecureBanner({ shown, pinned }: UiBannerProps) {
  const host = useModuleHost()
  const { fixOf, pending, overlay } = useAttentionFixes(undefined)
  const critical = (useWarnings().read?.items ?? []).filter(warning => warning.critical)
  const showing = critical.length > 0
  useEffect(() => shown(showing), [shown, showing])
  if (!showing) return overlay
  const own = critical.find(warning => warning.bar !== undefined)
  const fix = own && fixOf({ ...own, module: 'secure' })
  const words = own?.bar ?? (critical.length === 1 ? '**1 critical warning**: your agents can access your personal accounts.' : `**${critical.length} critical warnings**: your agents can access your personal accounts.`)
  return (
    <TopStrip role="alert" pinned={pinned}>
      <div className="flex h-full items-center gap-2 bg-danger px-4 text-sm text-background">
        <ShieldAlert className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 truncate" title={words.replaceAll('**', '')}>
          <InlineMarkdown text={words} />
        </span>
        <button type="button" disabled={pending} onClick={fix ?? (() => host.openPage('secure'))} className="relative shrink-0 rounded-sm font-medium underline underline-offset-2 outline-none after:absolute after:-inset-x-1 after:-inset-y-2 focus-visible:ring-2 focus-visible:ring-background">
          {fix && own.fix ? own.fix.label : 'See how to fix it'}
        </button>
      </div>
      {overlay}
    </TopStrip>
  )
}
