import { useState } from 'react'
import type { ProjectSummary } from '../../src/index.js'
import type { SettingsProps } from '../components/SettingsPage.js'
import { SHORTCUTS_ENTRY } from '../components/ShortcutList.js'
import { parseRoute, type Route } from '../lib/route.js'
import { useShortcut } from '../lib/shortcut.js'
import { back } from '../lib/use-route.js'
import type { Address } from './use-address.js'

/** Settings as the shell shows it: open or not, at what, and how it opens and closes. */
export type ShellSettings = ReturnType<typeof useShellSettings>

export function useShellSettings({ route, addresses, addressesRead, scope, navigate, adjust, showDashboard }: Address, projects: ProjectSummary[]) {
  // Settings (#958): a page of its own, `/settings/<entry>` (#2638), which names neither the page it
  // was opened from nor the project picked there (#2639); with `item`, at that page inside the entry.
  // Moving between its entries, from its list or from a link inside one, replaces the address, so
  // Back closes it rather than stepping through them. Closed, it goes back to the page it was opened
  // from, as the page left it; opened from a link, to the Overview.
  // The project picked where it was opened is the one a project's entry opens on when it is given none.
  const [settingsOver, setSettingsOver] = useState<string | null>(null)
  const showSettings = (entry = '', item?: string) => {
    const next: Route = { projectId: null, sessionId: null, settings: entry, ...(item ? { settingsItem: item } : {}) }
    if (route.settings !== undefined) return adjust(next, '', { move: true })
    setSettingsOver(scope)
    navigate(next)
  }
  useShortcut('shortcuts', () => showSettings(SHORTCUTS_ENTRY))
  const closeSettings = () => back(address => parseRoute(address, addresses).settings === undefined, showDashboard)
  // Settings as a page (his pick, 11-28): its list in the column, the entry in the main area; on a phone, one of them at a time.
  // Once what the address names is read: the project a project's entry opens on, and the entries the projects and their packages add.
  const settingsShown = route.settings !== undefined && addressesRead
  const settingsProps: SettingsProps = { entry: route.settings ?? '', openItem: route.settingsItem, onEntry: showSettings, onClose: closeSettings, scope: settingsShown ? settingsOver : scope, projects }

  return { settingsShown, settingsProps, showSettings, closeSettings }
}
