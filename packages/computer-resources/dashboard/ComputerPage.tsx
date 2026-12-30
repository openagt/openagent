import type { ReactNode } from 'react'
import { Card, Page, RowShapes, Slot, formatBytes, useModuleHost, usePolled } from '@openagt/ui/module'
import { TOO_OFTEN } from '../src/enough.js'
import { server, type Day, type Past } from './calls.js'
import { BarGraph, Legend, Part, type Bar } from './graphs.js'
import { percent, VerdictLine } from './VerdictLine.js'

// The page of the past months (#3340), which the Overview's card leads to: a bar a day since the first session, or a week once
// they are many. How often the computer was short of CPU or memory, how busy the agents kept it, and how many worked at once.

/** Of history: read again now and then. */
const EVERY_MS = 60_000
/** Past this many days a bar is a week: a day's would be too thin to point at. */
const MOST_DAYS = 180
/** Fewer days than this stand at the right, room before them: a first day is no bar as wide as the page. */
const LEAST_DAYS = 30

/** The date of a day, at noon, where no clock change moves it to another. */
function dateOf(day: string): Date {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(year!, month! - 1, date!, 12)
}

const monthOf = (day: string): string => dateOf(day).toLocaleDateString(undefined, { month: 'short' })
/** A day as people say it, its year too when it is not `today`'s. */
const nameOf = (day: string, today: string): string => dateOf(day).toLocaleDateString(undefined, { month: 'long', day: 'numeric', ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) })

/** A bar's days: one, or a week's. */
interface Column {
  key: string
  title: string
  mark?: string
  days: Day[]
}

/** The bars' days, oldest first: a day each, or a week each once they are many; the first of a month named. */
export function columnsOf(days: readonly Day[]): Column[] {
  const size = days.length > MOST_DAYS ? 7 : 1
  const columns: Column[] = []
  const name = (day: Day): string => nameOf(day.day, days.at(-1)!.day)
  // From today back, so the last bar is a whole week too.
  for (let end = days.length; end > 0; end -= size) {
    const its = days.slice(Math.max(0, end - size), end)
    columns.unshift({ key: its[0]!.day, title: its.length === 1 ? name(its[0]!) : `${name(its[0]!)} to ${name(its.at(-1)!)}`, days: its })
  }
  for (const [at, column] of columns.entries()) {
    const month = monthOf(column.days.at(-1)!.day)
    if (at === 0 || month !== monthOf(columns[at - 1]!.days.at(-1)!.day)) column.mark = month
  }
  const empty = Array.from({ length: Math.max(0, LEAST_DAYS - columns.length) }, (_, at): Column => ({ key: `before ${at}`, title: 'No session yet', days: [] }))
  return [...empty, ...columns]
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length

function Graph({ title, about, legend, children }: { title: string; about: string; legend?: ReactNode; children: ReactNode }) {
  return (
    <Part>
      <section aria-label={title}>
        <h2 className="font-medium">{title}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{about}</p>
        {legend}
        {children}
      </section>
    </Part>
  )
}

function Months({ past }: { past: Past }) {
  const columns = columnsOf(past.days)
  const each = past.days.length > MOST_DAYS ? 'Each week' : 'Each day'
  const bars = (parts: (days: Day[]) => Bar['parts']): Bar[] => columns.map(({ key, title, mark, days }) => ({ key, title, ...(mark !== undefined ? { mark } : {}), parts: days.length > 0 ? parts(days) : [] }))
  const measured = (days: Day[]) => days.flatMap(day => day.measured ?? [])
  const short = bars(days => {
    const its = measured(days)
    if (its.length === 0) return []
    const share = mean(its.map(day => day.short))
    return [{ tone: 'waiting', value: share, words: `${percent(share)} of the time` }]
  })
  const use = bars(days => {
    const its = measured(days)
    if (its.length === 0) return []
    const [other, agents] = [mean(its.map(day => day.other)), mean(its.map(day => day.agents))]
    if (!past.agentsKnown) return [{ tone: 'agents', value: other + agents, words: `${percent(other + agents)} in use` }]
    return [{ tone: 'other', value: other, words: `${percent(other)} everything else` }, { tone: 'agents', value: agents, words: `${percent(agents)} your agents` }]
  })
  const atOnce = bars(days => {
    const most = Math.max(...days.map(day => day.atOnce))
    return [{ tone: 'agents', value: most, words: most === 1 ? '1 agent' : `${most} agents` }]
  })
  const top = (of: Bar[]): number => Math.max(0, ...of.flatMap(bar => bar.parts.map(part => part.value)))
  const cpus = past.cpus === 1 ? 'the CPU' : `all ${past.cpus} CPUs`
  return (
    <Card>
      <VerdictLine verdict={past.verdict} />
      <Graph title="Time work had to wait for a free CPU, or memory ran short" about={`${each}, as a share of the time your agents were at work. We recommend a more powerful computer when it is above the line, ${percent(TOO_OFTEN)}, over 30 days.`}>
        <BarGraph bars={short} max={Math.max(TOO_OFTEN * 4, top(short) * 1.1)} limit={TOO_OFTEN} label={`How often this computer was short of CPU or memory, ${each.toLowerCase()}`} />
      </Graph>
      <Graph
        title="How much of the CPU is in use"
        about={`${each}, on average while your agents were at work. The line is ${cpus}.`}
        {...(past.agentsKnown ? { legend: <Legend className="mt-2" items={[{ tone: 'agents', words: 'Your agents' }, { tone: 'other', words: 'Everything else' }]} /> } : {})}
      >
        <BarGraph bars={use} max={1.1} limit={1} label={`How much of the CPU was in use, ${each.toLowerCase()}`} />
      </Graph>
      <Graph title="Agents at work at once" about={`The most ${each.toLowerCase()}. For the days before this computer was measured, by their sessions' logs.`}>
        <BarGraph bars={atOnce} max={Math.max(1, top(atOnce)) * 1.1} height={72} label={`The most agents at work at once, ${each.toLowerCase()}`} />
      </Graph>
    </Card>
  )
}

export function ComputerPage() {
  const host = useModuleHost()
  const { value, state, failing } = usePolled<Past | null>(() => server(host).past({}), null, EVERY_MS, [], { remember: 'computer-resources:past' })
  return (
    <Page title="This computer" {...(value ? { description: `${value.cpus === 1 ? '1 CPU' : `${value.cpus} CPUs`} · ${formatBytes(value.memory)} memory` } : {})}>
      <Slot of={{ value, state: value === null ? 'unknown' : state, ...(failing !== undefined ? { failing } : {}) }} shape={<RowShapes rows={6} />}>
        {past => past && <Months past={past} />}
      </Slot>
    </Page>
  )
}
