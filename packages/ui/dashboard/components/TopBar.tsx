import type { ReactNode } from 'react'

/**
 * A page's top bar, where the page puts it: over the chat alone, the panel beside it. Always lined
 * under, scrolled or not, with no fade under the line; an agent's page lays it over the chat's start,
 * see-through (ChatPane).
 */
export function TopBar({ children }: { children: ReactNode }) {
  // The line is drawn inside the bar's own height, as the panel's tab bar draws its own: the two
  // are as high, their lines level.
  return <div className="shadow-[inset_0_-1px_0_var(--color-border)]">{children}</div>
}
