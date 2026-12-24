import type { ReactNode } from 'react'
import { cn } from '@openagt/util-ui-elements'

/**
 * A line across the window's top, one line high (`--top-banner`): the daemon's banner, the new
 * version's. Over an opaque ground, so the strip's tint shows nothing under it. On a page that
 * scrolls as a page (`pinned`) it is fixed to the window, as the sidebar is, over the room it keeps
 * at the page's top: a sticky one went with the page as the browser bounced it at either end, up out
 * of view at the foot and down over the sidebar at the top.
 */
export function TopStrip({ role, pinned, children }: { role: 'alert' | 'status'; pinned: boolean; children: ReactNode }) {
  return (
    <div role={role} className="h-(--top-banner) shrink-0">
      <div className={cn('h-(--top-banner) bg-background', pinned && 'fixed inset-x-0 top-0 z-30')}>{children}</div>
    </div>
  )
}
