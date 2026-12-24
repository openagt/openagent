import { Fragment, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn, inPlace, Skeleton } from '@openagt/util-ui-elements'
import { MiddleCut, PageColumn, SidebarCorner, useModuleHost } from '@openagt/ui/module'

// The frame every page under the tickets list sits in (#1144, #685): the breadcrumb back to the
// list, then the page's own content, in the column every page has. A page under a list needs the
// same way out and the same measure wherever it goes, and the two were written out separately — so
// a change to one left the other reading as a different kind of page.

/** What a ticket page shows while its read is in flight, and when there is nothing to show. */
export function TicketPageNote({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>
}

/** A ticket's page while it is read, in its own shape: the title, the line of facts, the tabs, the text. A `Slot`'s `shape`. */
export function TicketPageShape() {
  return (
    <div>
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="mt-6 h-8 w-48" />
      <Skeleton className="mt-6 h-9 w-32" />
      <div className="mt-6 space-y-2">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </div>
  )
}

/** One step of the breadcrumb after "Tickets": a page that opens, a link to its address, or, last, the page itself. */
export interface Crumb {
  label: string
  open?: { href: string; go: () => void } | undefined
  /** A file's name, set as code. */
  file?: boolean | undefined
}

export function TicketPageShell({
  onBack,
  crumbs = [],
  aside,
  children,
}: {
  /** Back to the tickets list, as it was left: the breadcrumb's first step, a link to the list. */
  onBack: () => void
  /** The steps after "Tickets", down to this page. */
  crumbs?: readonly Crumb[]
  /** What stands at the side of the page from a wide screen up, and under it on a narrower one. */
  aside?: ReactNode
  children: ReactNode
}) {
  // A step's words are 16 high; its padding makes it a target of 24, 44 on a phone.
  const host = useModuleHost()
  const step = 'focus-ring min-w-0 truncate rounded-sm py-1 pointer-fine:hover:text-foreground pointer-fine:hover:underline max-md:-my-2 max-md:min-h-11'
  return (
    <div className="relative @container">
      <SidebarCorner />
    <PageColumn>
      <div className={cn(aside !== undefined && 'lg:grid lg:grid-cols-[minmax(0,1fr)_15.5rem] lg:gap-12')}>
        <div className="min-w-0">
          {/* A phone's top bar goes back to the list with its arrow and names it, so there the crumb is said, not drawn. */}
          <nav aria-label="Breadcrumb" className="mb-4 flex min-h-7 items-center gap-1 text-sm text-faint-foreground max-md:sr-only">
            <a href={host.pageHref('tickets')} className={`${step} shrink-0`} onClick={inPlace(onBack)}>
              Tickets
            </a>
            {crumbs.map((crumb, at) => (
              <Fragment key={at}>
                <ChevronRight className="size-3.5 shrink-0" aria-hidden />
                {crumb.open && at < crumbs.length - 1 ? (
                  // A title cut in its middle when long: a ticket is known by its start and its end.
                  <a href={crumb.open.href} className={cn(step, 'flex items-center')} onClick={inPlace(crumb.open.go)}>
                    <MiddleCut text={crumb.label} />
                  </a>
                ) : (
                  // A file's name gives way; a page's own short name ("Plan") stands whole, the title before it giving way.
                  <span className={crumb.file ? 'min-w-0 truncate font-mono text-xs' : 'shrink-0'} aria-current="page">
                    {crumb.label}
                  </span>
                )}
              </Fragment>
            ))}
          </nav>
          {children}
        </div>
        {aside !== undefined && <div className="min-w-0 max-lg:mt-12">{aside}</div>}
      </div>
    </PageColumn>
    </div>
  )
}
