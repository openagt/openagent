import { ShieldAlert } from 'lucide-react'
import type { SaidWarning } from '@openagt/hooks'
import { useAttentionFixes } from './Attention.js'
import { InlineMarkdown } from './Markdown.js'
import { TopStrip } from './TopStrip.js'

/** Where the warnings are listed, each with how to end it. */
const SECURE_PAGE = 'secure'

/**
 * The red bar on every page while a warning is critical (`app.warnings`): agents reach an account of
 * the person's, or run where they reach their files. Nothing closes it: it goes once what it says
 * is no longer so. One line high (`--top-banner`), as every strip across the window's top; its
 * press opens the page that lists the warnings, or is the fix of the one that has words for the
 * bar of its own (`bar`).
 */
export function CriticalStrip({ critical, pinned, onOpen }: { critical: readonly SaidWarning[]; pinned: boolean; onOpen: (page: string) => void }) {
  const { fixOf, pending, overlay } = useAttentionFixes(undefined)
  const own = critical.find(warning => warning.bar !== undefined)
  const fix = own && fixOf(own)
  const words = own?.bar ?? (critical.length === 1 ? '**1 critical warning**: your agents can access your personal accounts.' : `**${critical.length} critical warnings**: your agents can access your personal accounts.`)
  return (
    <TopStrip role="alert" pinned={pinned}>
      <div className="flex h-full items-center gap-2 bg-danger px-4 text-sm text-background">
        <ShieldAlert className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 truncate" title={words.replaceAll('**', '')}>
          <InlineMarkdown text={words} />
        </span>
        <button type="button" disabled={pending} onClick={fix ?? (() => onOpen(SECURE_PAGE))} className="relative shrink-0 rounded-sm font-medium underline underline-offset-2 outline-none after:absolute after:-inset-x-1 after:-inset-y-2 focus-visible:ring-2 focus-visible:ring-background">
          {fix && own.fix ? own.fix.label : 'See how to fix it'}
        </button>
      </div>
      {overlay}
    </TopStrip>
  )
}
