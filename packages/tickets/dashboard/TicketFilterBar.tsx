import { useEffect, useRef, useState } from 'react'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronDown, Search, X } from 'lucide-react'
import {
  EFFORT_BUCKETS,
  PRIORITY_BUCKETS,
  STAGES,
  UNCERTAINTY_BUCKETS,
  bucketUnionRange,
  defaultView,
  hasAnyFilter,
  rangeClauses,
  rangeFacetCounts,
  sortByKey,
  stageFacetCounts,
  toggled,
  topicFacetCounts,
  unlinkedCount,
  withBucketToggled,
  withNone,
  withRange,
  type RangeBucket,
  type RangeFilter,
  type SortKey,
  type TicketFilters,
  type TicketRow,
  type TicketsLayout,
  type TicketsView,
} from './lib/ticket-filter.js'
import {
  cn,
  Button,
  Checkbox,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Segmented,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useIsMobile,
} from '@openagt/ui/module'
import { Separator } from './ui/separator.js'
import { RangeSlider } from './ui/slider.js'

// The /tickets toolbar (#1144): search, faceted filters, sort, grouping — the page's whole viewing
// state in one row. All state lives in the caller's TicketsView (mirrored to the URL there); this
// component only reads the pool to put counts on the options.

/** A facet option row inside a popover: checkbox, label, count right-aligned. */
function OptionRow({
  label,
  count,
  checked,
  onChange,
  tone,
}: {
  label: string
  count: number
  checked: boolean
  onChange: (next: boolean) => void
  tone?: string | undefined
}) {
  return (
    // The whole row is the target: 32 high, 44 on a phone, as a menu's items are.
    <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm select-none transition-colors pointer-fine:hover:bg-accent max-md:min-h-11">
      <Checkbox checked={checked} onCheckedChange={next => onChange(next === true)} aria-label={label} />
      <span className={cn('min-w-0 flex-1 truncate', tone)}>{label}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
    </label>
  )
}

/**
 * A facet popover's body. On a phone its rows are 44 high, so their words sit 6 further from the
 * popover's top and bottom than a 32-high row's; the body pulls in by as much, and the words keep
 * one inset on all four sides.
 */
const FACET_BODY = 'max-md:-my-1.5'

/** A ghost chip of the filter row: filled while what it says is applied. */
const CHIP_ON = 'bg-accent text-accent-foreground'

/** A facet's trigger: its name, and once set, what it is set to. The PopoverTrigger clones
 *  this with its own handlers via `render`, so everything unknown is forwarded to the Button. */
function FacetTrigger({ label, value, ...props }: { label: string; value: string | undefined } & React.ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost" size="sm" {...props} className={cn('gap-1 text-muted-foreground', value !== undefined && CHIP_ON)}>
      {label}
      {value !== undefined && <span className="max-w-40 truncate font-normal">{value}</span>}
      <ChevronDown className="size-3.5 text-faint-foreground" aria-hidden />
    </Button>
  )
}

/** What a set facet says on its chip: the picked options, or the count of them past two. */
function picked(labels: readonly string[]): string | undefined {
  if (labels.length === 0) return undefined
  return labels.length > 2 ? `${labels.length}` : labels.join(', ')
}

/** What a set numeric facet says on its chip: its range, or its picked buckets, and "none". */
function rangeValue(filter: RangeFilter, buckets: readonly RangeBucket[], noneLabel: string): string | undefined {
  const parts = filter.range ? [`${filter.range[0]}–${filter.range[1]}`] : buckets.filter(bucket => filter.buckets.includes(bucket.id)).map(bucket => bucket.label)
  return picked(filter.none ? [...parts, noneLabel] : parts)
}

/**
 * One numeric facet (#1144): quick bucket checkboxes, a fine-grained min-max slider, and the
 * "names no value" row. Buckets and slider drive the same selection, so the update helpers clear
 * one when the other engages; `none` composes with either.
 */
function RangeFacet({
  label,
  noneLabel,
  buckets,
  filter,
  counts,
  onChange,
}: {
  label: string
  noneLabel: string
  buckets: readonly RangeBucket[]
  filter: RangeFilter
  counts: { buckets: Record<string, number>; none: number }
  onChange: (next: RangeFilter) => void
}) {
  return (
    <Popover>
      <PopoverTrigger render={<FacetTrigger label={label} value={rangeValue(filter, buckets, noneLabel)} />} />
      <PopoverContent className="w-56">
        <div className={FACET_BODY}>
          {buckets.map(bucket => (
            <OptionRow
              key={bucket.id}
              label={`${bucket.label} (${bucket.min}–${bucket.max})`}
              count={counts.buckets[bucket.id] ?? 0}
              checked={filter.buckets.includes(bucket.id)}
              onChange={() => onChange(withBucketToggled(filter, bucket.id))}
            />
          ))}
          {/* The rules start where the ticks and the words do and end where the counts do, on the rows' inset
              (w-auto: the separator's own full width would run its margins past the right edge). */}
          <Separator className="mx-2 my-1 w-auto" />
          <RangeRow label={label} buckets={buckets} filter={filter} onChange={onChange} />
          {(counts.none > 0 || filter.none) && (
            <>
              <Separator className="mx-2 my-1 w-auto" />
              <OptionRow label={noneLabel} count={counts.none} checked={filter.none} onChange={next => onChange(withNone(filter, next))} />
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * A numeric facet's slider. It mirrors the bucket selection whenever it can: a contiguous union
 * (one bucket, or adjacent ones) IS a range, so the thumbs sit on it and dragging refines from
 * there (withRange takes over and clears the buckets). Only a selection that skips a middle
 * bucket — which no [min,max] pair can express — dims the slider; still live, not disabled, so
 * the gray reads as "not currently applied" rather than a dead end.
 */
function RangeRow({
  label,
  buckets,
  filter,
  onChange,
}: {
  label: string
  buckets: readonly RangeBucket[]
  filter: RangeFilter
  onChange: (next: RangeFilter) => void
}) {
  const union = bucketUnionRange(filter, buckets)
  const lowest = Math.min(...buckets.map(bucket => bucket.min))
  const highest = Math.max(...buckets.map(bucket => bucket.max))
  const dimmed = filter.buckets.length > 0 && union === null
  const displayed = filter.range ?? union
  return (
    <div
      className={cn('px-2 py-2', dimmed && 'opacity-40')}
      data-dimmed={dimmed || undefined}
      title={dimmed ? 'You picked levels that are not next to each other. Dragging the range replaces them.' : undefined}
    >
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Range: {displayed ? `${displayed[0]}–${displayed[1]}` : dimmed ? 'several' : 'any'}</span>
        {filter.range && (
          <button
            type="button"
            aria-label={`Clear the ${label.toLowerCase()} range`}
            onClick={() => onChange(withRange(filter, null))}
            className="focus-ring relative rounded-sm text-muted-foreground after:absolute after:-inset-1 hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      <RangeSlider
        aria-label={`${label} range`}
        min={lowest}
        max={highest}
        value={displayed ?? [lowest, highest]}
        onValueChange={next => onChange(withRange(filter, next))}
      />
      {/* The range's ends, named under them. */}
      <div aria-hidden className="mt-1 flex justify-between text-xs tabular-nums text-muted-foreground">
        <span>{lowest}</span>
        <span>{highest}</span>
      </div>
    </div>
  )
}

/** A plain checkbox-list facet (topics, stage, project): options with counts, nothing more. */
function CheckFacet({
  label,
  value,
  children,
}: {
  label: string
  /** What the facet is set to, as its chip says it; none while it is not set. */
  value: string | undefined
  children: React.ReactNode
}) {
  return (
    <Popover>
      <PopoverTrigger render={<FacetTrigger label={label} value={value} />} />
      <PopoverContent className="w-56">
        <div className={FACET_BODY}>{children}</div>
      </PopoverContent>
    </Popover>
  )
}

const SORT_LABELS: Record<SortKey, string> = { priority: 'Priority', date: 'Date', title: 'Title', effort: 'Effort' }

/** What each direction *means* per key — "descending" says nothing until you know the key. */
const DIR_LABELS: Record<SortKey, Record<'asc' | 'desc', string>> = {
  date: { desc: 'Newest first', asc: 'Oldest first' },
  priority: { desc: 'Highest first', asc: 'Lowest first' },
  title: { asc: 'A to Z', desc: 'Z to A' },
  effort: { asc: 'Easiest first', desc: 'Hardest first' },
}

export function TicketFilterBar({
  view,
  rows,
  reading = false,
  spansProjects,
  onChange,
}: {
  /** The page's viewing state; every control edits a copy and hands it back. */
  view: TicketsView
  /** The full unfiltered pool, for the option counts. */
  rows: TicketRow[]
  /** The tickets are not read yet: the facets most backlogs have hold their room, unseen, so the sort after them does not move when they come. */
  reading?: boolean
  /** The page shows more than one project: it can be grouped by them. */
  spansProjects: boolean
  onChange: (next: TicketsView) => void
}) {
  const f = view.filters
  const set = (patch: Partial<TicketFilters>) => onChange({ ...view, filters: { ...f, ...patch } })

  // `/` focuses the search from anywhere on the page (unless something is already being typed
  // into) — the shortcut every issue tracker has taught. A keycap chip on the field advertises
  // it, and steps aside once the field is focused or filled.
  const searchRef = useRef<HTMLInputElement>(null)
  const [searchFocused, setSearchFocused] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const topicFacet = topicFacetCounts(rows, f)
  const stageCounts = stageFacetCounts(rows, f)
  const notLinked = unlinkedCount(rows, f)
  const anyEffort = rows.some(r => r.ticket.effort !== undefined)
  const anyUncertainty = rows.some(r => r.ticket.uncertainty !== undefined)
  const filtered = hasAnyFilter(f)

  const phone = useIsMobile()
  // On a phone the search is a press at the strip's end that opens the field over the strip.
  const [searchOpen, setSearchOpen] = useState(false)
  const searching = phone && (searchOpen || f.q !== '')
  const field = (
    <div className="relative min-w-0 max-md:flex-1">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint-foreground" aria-hidden />
      <Input
        name="search-tickets"
        ref={searchRef}
        value={f.q}
        autoFocus={searching && f.q === ''}
        onChange={e => set({ q: e.target.value })}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => setSearchFocused(false)}
        placeholder="Search tickets"
        aria-label="Search tickets"
        className="border-transparent bg-accent pr-8 pl-9 hover:border-transparent md:w-55"
      />
      {!searchFocused && f.q === '' && (
        // The key that focuses the search: not said where there is no keyboard.
        <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded-sm px-1.5 text-xs text-faint-foreground ring-1 ring-hairline pointer-coarse:hidden">/</kbd>
      )}
    </div>
  )
  if (searching)
    return (
      <div className="flex items-center gap-2">
        {field}
        <Button variant="ghost" size="icon" aria-label="Close the search" className="-mr-2 text-muted-foreground" onClick={() => (set({ q: '' }), setSearchOpen(false))}>
          <X className="size-4" aria-hidden />
        </Button>
      </div>
    )

  // The sort ends the filters; on a phone it stands beside the search, at its size, its glyph alone.
  const sort = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button variant="ghost" size={phone ? 'icon' : 'sm'} aria-label={`Sorted by ${SORT_LABELS[view.sort.key].toLowerCase()}, ${DIR_LABELS[view.sort.key][view.sort.dir].toLowerCase()}`} className="shrink-0 gap-1 text-muted-foreground">
            {view.sort.dir === 'desc' ? <ArrowDownWideNarrow className="size-3.5 max-md:size-4" aria-hidden /> : <ArrowUpNarrowWide className="size-3.5 max-md:size-4" aria-hidden />}
            {/* On a phone the glyph alone, the search press's size, its words to a screen reader. */}
            <span className="max-md:sr-only">Sorted by {SORT_LABELS[view.sort.key].toLowerCase()}</span>
          </Button>
        }
      />
      <DropdownMenuContent>
        {/* A key starts at its natural direction; the direction is the pair under the keys, each
            saying what it means for the key ("descending" says nothing until you know the key). */}
        {(Object.keys(SORT_LABELS) as SortKey[]).map(key => (
          <DropdownMenuCheckboxItem
            key={key}
            closeOnClick={false}
            checked={view.sort.key === key}
            onCheckedChange={() => {
              if (view.sort.key !== key) onChange({ ...view, sort: sortByKey(key) })
            }}
          >
            {SORT_LABELS[key]}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        {(['desc', 'asc'] as const).map(dir => (
          <DropdownMenuCheckboxItem
            key={dir}
            closeOnClick={false}
            checked={view.sort.dir === dir}
            onCheckedChange={() => onChange({ ...view, sort: { ...view.sort, dir } })}
          >
            {DIR_LABELS[view.sort.key][dir]}
          </DropdownMenuCheckboxItem>
        ))}
        {spansProjects && view.layout === 'list' && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem
              checked={view.group === 'project'}
              onCheckedChange={() => onChange({ ...view, group: view.group === 'project' ? 'none' : 'project' })}
            >
              Group by project
            </DropdownMenuCheckboxItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  // The list or the board, beside the search; on a phone beside the sort.
  const layout = (
    <Segmented<TicketsLayout>
      label="Show the tickets as"
      value={view.layout}
      options={[
        { value: 'list', label: 'List' },
        { value: 'board', label: 'Board', description: 'A column per stage, a card per ticket' },
      ]}
      onChange={next => onChange({ ...view, layout: next })}
      className="shrink-0"
    />
  )

  const hasTopic = topicFacet.topics.length > 0 || topicFacet.none > 0
  const hasLink = notLinked > 0 || f.unlinked
  const topicRows = (
    <>
      {topicFacet.topics.map(([topic, count]) => (
        <OptionRow
          key={topic}
          label={topic}
          count={count}
          checked={f.topics.includes(topic)}
          onChange={() => set({ topics: toggled(f.topics, topic) })}
        />
      ))}
      {(topicFacet.none > 0 || f.topicsNone) && (
        <>
          {topicFacet.topics.length > 0 && <Separator className="my-1" />}
          <OptionRow label="No topics" count={topicFacet.none} checked={f.topicsNone} onChange={topicsNone => set({ topicsNone })} />
        </>
      )}
    </>
  )

  return (
    <div className="flex items-start gap-2 max-md:items-center">
      {/* The filters, then the sort, wrapping where they meet the search, on a phone too: every filter whole, none
          behind a scroll's faded end. */}
      <div className="-ml-2 flex min-w-0 flex-wrap items-center gap-1 max-md:flex-1">
      <RangeFacet
        label="Priority"
        noneLabel="No priority"
        buckets={PRIORITY_BUCKETS}
        filter={f.priority}
        counts={rangeFacetCounts(rows, f, 'priority')}
        onChange={priority => set({ priority })}
      />

      <CheckFacet label="Stage" value={picked(STAGES.filter(stage => f.stage.includes(stage.id)).map(stage => stage.label))}>
        {STAGES.map(stage => (
          <OptionRow
            key={stage.id}
            label={stage.label}
            count={stageCounts[stage.id]}
            checked={f.stage.includes(stage.id)}
            onChange={() => set({ stage: toggled(f.stage, stage.id) as typeof f.stage })}
          />
        ))}
      </CheckFacet>

      {reading && (
        <span aria-hidden className="invisible contents">
          {phone ? (
            <FacetTrigger label="More filters" value={undefined} tabIndex={-1} />
          ) : (
            <>
              <FacetTrigger label="Topic" value={undefined} tabIndex={-1} />
              <Button variant="ghost" size="sm" tabIndex={-1}>
                No linked issue
              </Button>
            </>
          )}
        </span>
      )}
      {/* On a phone the topics and "No linked issue" are one press, so no filter stands alone on a line of its own. */}
      {phone && (hasTopic || hasLink) && (
        <CheckFacet label="More filters" value={picked([...f.topics, ...(f.topicsNone ? ['No topics'] : []), ...(f.unlinked ? ['No linked issue'] : [])])}>
          {hasTopic && topicRows}
          {hasTopic && hasLink && <Separator className="my-1" />}
          {hasLink && <OptionRow label="No linked issue" count={notLinked} checked={f.unlinked} onChange={unlinked => set({ unlinked })} />}
        </CheckFacet>
      )}
      {!phone && hasTopic && (
        <CheckFacet label="Topic" value={picked(f.topicsNone ? [...f.topics, 'No topics'] : f.topics)}>
          {topicRows}
        </CheckFacet>
      )}

      {(anyEffort || rangeClauses(f.effort) > 0) && (
        <RangeFacet
          label="Effort"
          noneLabel="Not rated"
          buckets={EFFORT_BUCKETS}
          filter={f.effort}
          counts={rangeFacetCounts(rows, f, 'effort')}
          onChange={effort => set({ effort })}
        />
      )}

      {(anyUncertainty || rangeClauses(f.uncertainty) > 0) && (
        <RangeFacet
          label="Uncertainty"
          noneLabel="Not rated"
          buckets={UNCERTAINTY_BUCKETS}
          filter={f.uncertainty}
          counts={rangeFacetCounts(rows, f, 'uncertainty')}
          onChange={uncertainty => set({ uncertainty })}
        />
      )}

      {!phone && hasLink && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => set({ unlinked: !f.unlinked })}
          className={cn('text-muted-foreground', f.unlinked && CHIP_ON)}
          aria-pressed={f.unlinked}
          title={`${notLinked} not linked to an issue`}
        >
          No linked issue
        </Button>
      )}

      {filtered && (
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onChange({ ...view, filters: defaultView().filters })}>
          <X className="size-3.5" aria-hidden /> Clear
        </Button>
      )}

        {!phone && sort}
      </div>
      {phone && layout}
      {phone && sort}
      {phone ? (
        <Button variant="ghost" size="icon" aria-label="Search tickets" className="-mr-2 text-muted-foreground" onClick={() => setSearchOpen(true)}>
          <Search className="size-4" aria-hidden />
        </Button>
      ) : (
        <div className="ml-auto flex items-center gap-2">
          {layout}
          {field}
        </div>
      )}
    </div>
  )
}
