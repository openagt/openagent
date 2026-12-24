import { ChevronRight } from 'lucide-react'
import { cn, PageLink, Panel, PanelGroup, PanelRow } from '@openagt/util-ui-elements'
import { PanelShape, Slot, useModuleHost, useProjects, type UiCardProps } from '@openagt/ui/module'
import { useSeen } from './use-seen.js'
import { useTips } from './tips.js'

/** How many tips the card shows: the next ones come in as the first are opened. */
const SHOWN = 3

/**
 * The Overview's card of tips (Rom's #2450): the next three the person has not opened, each a
 * press that goes right to its place, and the way to the page of them all. Gone once every tip is
 * opened; a new tip brings it back. Until the person opened one, or the page, a soft light goes over
 * it now and then (`styles.css`).
 */
export function DiscoverCard({ projects }: UiCardProps) {
  const host = useModuleHost()
  const everyProject = useProjects()
  const read = useSeen()
  const tips = useTips(projects.length < everyProject.length ? projects[0]?.id : undefined)
  const { opened, visited } = read.value
  const fresh = tips.filter(tip => !opened.includes(tip.id))
  if (read.state !== 'unknown' && fresh.length === 0) return null
  return (
    <PanelGroup
      bare
      title="Discover"
      // How many are new, as a number on a pill (Rom, 12-02: the card, not a press on the rail, with a number on it).
      badge={
        read.state === 'unknown' ? undefined : (
          <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-info px-1.5 text-xs leading-none font-bold text-background tabular-nums">
            <span aria-hidden>{fresh.length}</span>
            <span className="sr-only">{fresh.length} new</span>
          </span>
        )
      }
      action={
        <PageLink href={host.pageHref('discover')} onOpen={() => host.openPage('discover')}>
          All tips
        </PageLink>
      }
    >
      <Slot of={read} shape={<PanelShape rows={SHOWN} />} className="flex flex-col *:grow">
        {() => (
          <Panel className={cn('content-start', opened.length === 0 && !visited && 'discover-light')}>
            {fresh.slice(0, SHOWN).map(tip => (
              <PanelRow
                key={tip.id}
                state={<tip.icon className="size-4 text-muted-foreground" aria-hidden />}
                title={tip.name}
                meta={[tip.line]}
                fact={<ChevronRight className="my-0.5 size-4" aria-hidden />}
                href={tip.href}
                external={tip.go === undefined}
                onClick={() => {
                  read.openTip(tip.id)
                  tip.go?.()
                }}
              />
            ))}
          </Panel>
        )}
      </Slot>
    </PanelGroup>
  )
}
