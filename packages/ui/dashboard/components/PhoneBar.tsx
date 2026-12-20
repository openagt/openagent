import { createContext, type ComponentType } from 'react'
import { ArrowLeft, Blocks, Ellipsis, LayoutDashboard, Plus } from 'lucide-react'
import { cn } from '../lib/utils.js'
import { inPlace } from '../lib/in-place.js'
import { Button } from './ui/button.js'
import { useSidebar } from './ui/sidebar.js'

/** Where a page's count is drawn while a {@link PhoneBar} names the page: beside that name. None where no bar is drawn. */
export const PhoneBarCount = createContext<HTMLElement | null>(null)

/** Where a page's own press is drawn while a {@link PhoneBar} names the page (the Overview's Customize): at that bar's end. None where no bar is drawn. */
export const PhoneBarActions = createContext<HTMLElement | null>(null)

/**
 * The top row of a page that has none of its own: the page's name and the page's count, which the
 * page draws into `countSlot`, then the page's own press, which it draws into `actionsSlot`. It stays at the top as the page scrolls, under the daemon's banner
 * while that shows. Given `onBack` (a page under a module's page: a ticket of the Tickets), a back
 * arrow stands first, as a session's bar has one.
 */
export function PhoneBar({ title, countSlot, actionsSlot, onBack }: { title: string; countSlot: (slot: HTMLElement | null) => void; actionsSlot: (slot: HTMLElement | null) => void; onBack?: (() => void) | undefined }) {
  return (
    <div data-phone-bar="" className="sticky top-(--top-banner,0px) z-20 flex h-12 shrink-0 items-center gap-2 border-b border-border bg-background px-4 text-sm font-medium">
      {/* The arrow's glyph on the bar's 16 inset, the press pulled out by its padding (spacing.md 4). */}
      {onBack && (
        <Button variant="ghost" size="icon-bar" className="-ml-1.5 text-muted-foreground" aria-label="Back" onClick={onBack}>
          <ArrowLeft className="size-4" aria-hidden />
        </Button>
      )}
      <span className="truncate">{title}</span>
      <span ref={countSlot} className="shrink-0 font-normal tabular-nums text-muted-foreground empty:hidden" />
      <span ref={actionsSlot} className="ml-auto flex shrink-0 items-center empty:hidden" />
    </div>
  )
}

/** How many of the modules' pages the bar holds; the others are under More. */
const PAGES_IN_BAR = 2

type BarPage = { segment: string; label: string; icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }> | undefined }

/**
 * A phone's bar of pages, at the foot of every page but a session's (whose top bar has a back arrow): the Overview, with how many things wait on the
 * person in amber; the first two of the modules' pages; New, the "New agent session" page; and More,
 * the sidebar as a sheet, which holds the sessions, every page and the person. Each a 56-high press,
 * its icon over its name; the page that is open lit, a pill behind its icon and its word in the text's
 * colour. The Overview's count is a small amber chip at its icon's corner.
 */
export function PagesBar({
  pages,
  activePage,
  overviewActive,
  overviewHref,
  onOverview,
  pageHref,
  onPage,
  newHref,
  newActive,
  onNew,
  waiting,
}: {
  /** The modules' pages, in the sidebar's order; null while they are not known, when the bar is drawn empty, so no press moves as they come. */
  pages: readonly BarPage[] | null
  /** The page shown, by its segment, or null. */
  activePage: string | null
  overviewActive: boolean
  overviewHref: string
  onOverview: () => void
  pageHref: (segment: string) => string
  onPage: (segment: string) => void
  /** The "New agent session" page, as the sidebar's New opens it. */
  newHref: string
  newActive: boolean
  onNew: () => void
  /** How many things wait on the person: the Overview's count. */
  waiting: number
}) {
  const { openMobile, setOpenMobile } = useSidebar()
  const item = (active: boolean) =>
    cn('focus-ring-inset relative flex h-full min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors', active ? 'text-foreground' : 'text-muted-foreground active:text-foreground')
  // 44 by 26 behind every icon, filled only on the page that is open.
  const pill = (active: boolean) => cn('relative flex h-6.5 w-11 items-center justify-center rounded-full transition-colors', active && 'bg-foreground/8')
  return (
    // As high as `--pages-bar` (tailwind.css), its rule inside it and its presses filling the rest: the height `--foot`
    // is set from, which a page's part kept to the window's foot stands on.
    <nav aria-label="Pages" data-pages-bar="" className="sticky bottom-0 z-20 flex h-(--pages-bar) shrink-0 border-t border-hairline bg-background">
      {pages && (
        <>
          <a href={overviewHref} onClick={inPlace(onOverview)} aria-current={overviewActive ? 'page' : undefined} aria-label={waiting > 0 ? `Overview, ${waiting} waiting on human` : 'Overview'} className={item(overviewActive)}>
            <span className={pill(overviewActive)}>
              <LayoutDashboard className="size-5" aria-hidden />
              {/* The waiting pill's soft amber, on the page's colour so the icon under it does not show through, and ringed by it. */}
              {waiting > 0 && (
                <span aria-hidden className="absolute -top-1 -right-1 rounded-full bg-background ring-2 ring-background">
                  <span className="flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-warning/15 px-1 text-xs leading-none font-semibold text-warning tabular-nums">{waiting}</span>
                </span>
              )}
            </span>
            <span aria-hidden className="max-w-full truncate px-1">Overview</span>
          </a>
          {pages.slice(0, PAGES_IN_BAR).map(page => {
            const Icon = page.icon ?? Blocks
            const active = activePage === page.segment
            return (
              <a key={page.segment} href={pageHref(page.segment)} onClick={inPlace(() => onPage(page.segment))} aria-current={active ? 'page' : undefined} className={item(active)}>
                <span className={pill(active)}>
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="max-w-full truncate px-1">{page.label}</span>
              </a>
            )
          })}
          <a href={newHref} onClick={inPlace(onNew)} aria-current={newActive ? 'page' : undefined} className={item(newActive)}>
            <span className={pill(newActive)}>
              <Plus className="size-5" aria-hidden />
            </span>
            <span className="max-w-full truncate px-1">New</span>
          </a>
          <button type="button" aria-expanded={openMobile} onClick={() => setOpenMobile(!openMobile)} className={item(openMobile)}>
            <span className={pill(openMobile)}>
              <Ellipsis className="size-5" aria-hidden />
            </span>
            <span className="max-w-full truncate px-1">More</span>
          </button>
        </>
      )}
    </nav>
  )
}
