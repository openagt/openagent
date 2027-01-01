import { PanelLeft } from 'lucide-react'
import { Button } from './ui/button.js'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip.js'
import { useOptionalSidebar, useSidebar } from './ui/sidebar.js'
import { shortcut } from '../lib/shortcut.js'

// The sidebar hidden and shown again, as Claude Code's is: its button in the sidebar's own top row
// hides it, and while it is hidden the same button stands at the start of the page's top row (an
// agent's bar, the "New agent session" page's, a page's header) to show it. Cmd/Ctrl+B does both. A phone's
// sidebar is a sheet, opened from the bar of pages (PagesBar): there the button in its top row closes it.
// Hidden, its column comes out over the page from the rail (SessionHistory): there the same button keeps it open.

const SHORTCUT = shortcut('B')

/** In the sidebar's top row: hides it, and on a phone closes its sheet; in its column out over the page, keeps it open. */
export function HideSidebarButton() {
  const { isMobile, open, toggleSidebar } = useSidebar()
  return <ToggleButton label={!isMobile && !open ? 'Keep the sidebar open' : 'Hide the sidebar'} onClick={toggleSidebar} />
}

/** At the start of a page's top row while the sidebar is hidden: shows it again. A page drawn without the shell has no sidebar to show. */
export function ShowSidebarButton() {
  const sidebar = useOptionalSidebar()
  if (!sidebar) return null
  const { isMobile, open, toggleSidebar } = sidebar
  if (isMobile || open) return null
  return <ToggleButton label="Show the sidebar" onClick={toggleSidebar} />
}

/**
 * On a page with no top bar of its own (Logs, a ticket), while the sidebar is hidden: the button that
 * shows it again, in the page's corner, where the Overview's stands (his ask, 12-02). Inside a box that is
 * `relative @container`; where the page's column comes near the corner it takes its own row over the column.
 */
export function SidebarCorner() {
  const sidebar = useOptionalSidebar()
  if (!sidebar || sidebar.isMobile || sidebar.open) return null
  return (
    <div className="flex h-11 items-center pl-4 @min-[66rem]:absolute @min-[66rem]:top-0 @min-[66rem]:left-0">
      <ShowSidebarButton />
    </div>
  )
}

function ToggleButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip>
      {/* A press of 28 whose hit area is 44 on a phone. */}
      <TooltipTrigger render={<Button data-sidebar-toggle variant="ghost" size="icon-bar" className="text-muted-foreground" aria-label={label} onClick={onClick} />}>
        <PanelLeft className="h-4 w-4" aria-hidden />
      </TooltipTrigger>
      <TooltipContent>
        {label} <span className="text-muted-foreground">{SHORTCUT}</span>
      </TooltipContent>
    </Tooltip>
  )
}
