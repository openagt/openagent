import { useState } from 'react'
import type { Peek } from '../components/SessionHistory.js'
import { formatRoute, type Route } from '../lib/route.js'
import { setSidebarHidden, useSidebarHidden } from '../lib/sidebar-width.js'
import type { Address } from './use-address.js'
import type { ShellSettings } from './use-shell-settings.js'

/** The sidebar's column: the project it shows, which is the picked one or, with the sidebar hidden, the one peeked at. */
export function useColumn({ scope, scoped, navigate, addresses, selectScope }: Address, { settingsShown, showSettings }: ShellSettings) {
  // Hidden by its button or Cmd/Ctrl+B, and remembered; a phone's sheet is opened apart from it.
  const sidebarHidden = useSidebarHidden()
  // With the sidebar hidden, the rail's press the pointer rests on (SessionHistory), Home's, a project's or Settings',
  // whose column is out over the page (his idea, 12-02, pick A); undefined while none is.
  const [peek, setPeek] = useState<Peek | undefined>(undefined)
  const peeking = sidebarHidden && peek !== undefined
  const peekScope = peeking && peek !== 'settings' ? peek.scope : undefined
  // The project the sidebar's column shows: the picked one, or the one peeked at.
  const column = peekScope !== undefined ? peekScope : scope
  // The column is out for another than the picked one: nothing in it is the page shown.
  const elsewhere = peekScope !== undefined && peekScope !== scope

  /** Go to another page (`Address.go`) from the sidebar's column: the project it shows is the one kept. */
  const columnGo = (next: Route) => navigate(scoped(next, column))
  const columnHref = (next: Route) => formatRoute(scoped(next, column), addresses)
  // Shown again, by the column's own press out over the page, its shortcut or a page's: the column it showed is kept, picked.
  const keepOpen = (open: boolean) => {
    if (open && elsewhere) selectScope(column)
    if (open && peeking && peek === 'settings' && !settingsShown) showSettings()
    setPeek(undefined)
    setSidebarHidden(!open)
  }
  return { sidebarHidden, peek, setPeek, peeking, peekScope, column, elsewhere, columnGo, columnHref, keepOpen }
}
