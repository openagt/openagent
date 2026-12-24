import { useEffect } from 'react'
import { Check } from 'lucide-react'
import { buttonVariants, Card, cn, inPlace } from '@openagt/util-ui-elements'
import { Page, RowShapes, Slot, type UiPageProps } from '@openagt/ui/module'
import { useSeen, type SeenRead } from './use-seen.js'
import { useTips, type Tip } from './tips.js'

/** The page of every tip: what it is, and the press that goes to its place. A blue dot is one not opened yet. */
export function DiscoverPage({ projectId }: UiPageProps) {
  const read = useSeen()
  const tips = useTips(projectId ?? undefined)
  const { opened, visited } = read.value
  // Opening the page is seen once: from then on the card's light is still.
  const first = read.state === 'fresh' && !visited
  useEffect(() => {
    if (first) read.visitPage()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first])
  const left = tips.filter(tip => !opened.includes(tip.id)).length
  return (
    <Page title="Discover" description={`What OpenAgent can do that is easy to miss.${read.state !== 'unknown' && left > 0 ? ` ${left} you have not opened yet.` : ''}`}>
      <Slot of={read} shape={<RowShapes rows={4} />}>
        {() => (
          <ul className="grid gap-4 md:grid-cols-2">
            {tips.map(tip => (
              <TipCard key={tip.id} tip={tip} opened={opened.includes(tip.id)} onOpen={read.openTip} />
            ))}
          </ul>
        )}
      </Slot>
    </Page>
  )
}

function TipCard({ tip, opened, onOpen }: { tip: Tip; opened: boolean; onOpen: SeenRead['openTip'] }) {
  return (
    <li aria-label={tip.name} className="flex">
      <Card className="flex grow flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
            <tip.icon className="size-4" />
          </span>
          <h2 className="min-w-0 flex-1 text-sm font-medium">{tip.name}</h2>
          {opened ? (
            <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
              <Check className="size-3.5" aria-hidden />
              Opened
            </span>
          ) : (
            <span role="img" aria-label="Not opened yet" className="size-2 shrink-0 rounded-full bg-info" />
          )}
        </div>
        <p className="grow text-sm text-muted-foreground">{tip.about}</p>
        <a
          href={tip.href}
          {...(tip.go === undefined ? { target: '_blank', rel: 'noreferrer' } : {})}
          onClick={tip.go === undefined ? () => onOpen(tip.id) : inPlace(() => {
            onOpen(tip.id)
            tip.go?.()
          })}
          className={cn(buttonVariants({ variant: opened ? 'ghost' : 'secondary' }), 'self-start max-md:h-11', opened && '-ml-3 text-muted-foreground')}
        >
          {tip.press}
        </a>
      </Card>
    </li>
  )
}
