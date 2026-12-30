import type { ReactNode } from 'react'
import { Card, NO_PROJECT, PageLink, PanelGroup, PartDescription, Skeleton, Slot, formatBytes, inPlace, useModuleHost, usePolled } from '@openagt/ui/module'
import { server, type Now } from './calls.js'
import { AreaGraph, Legend, Part, type Layer, type Tone } from './graphs.js'
import { VerdictLine } from './VerdictLine.js'

// The Overview's card of this computer (#3340): whether it is powerful enough for its agents, its CPU and its memory over the
// last hour, the agents' share apart from everything else, the sessions using the most, and its GPU and its disk.

/** How often it is read again: as often as the computer is looked at. */
const EVERY_MS = 5_000
const SPAN_MS = 60 * 60_000
/** Over the line of all there is, some room, for its words. */
const HEADROOM = 1.15
/** The most tasks the CPU's graph has room for, as a multiple of the CPUs: past it, what does run would be too flat to see. */
const MOST = 3.5

const whole = (share: number): number => Math.round(share * 100)

/** One of the two graphs: its name, all there is, how much is used, whose it is, and the last hour. */
function Used({ name, all, used, legend, children }: { name: string; all: string; used: string; legend: { tone: Tone; words: string }[]; children: ReactNode }) {
  return (
    <section aria-label={name} className="min-w-0">
      <div className="flex justify-between gap-2">
        <h3 className="font-medium">{name}</h3>
        <span className="text-xs leading-5 text-muted-foreground">{all}</span>
      </div>
      <p className="text-2xl font-semibold">{used}</p>
      <Legend items={legend} />
      {children}
    </section>
  )
}

/** The agents' part and everything else's, in whole percents that add up to the `total` beside them. */
function shares(known: boolean, total: number, agents: number): { tone: Tone; words: string }[] {
  return known ? [{ tone: 'agents', words: `${agents}% your agents` }, { tone: 'other', words: `${total - agents}% everything else` }] : []
}

function Graphs({ now: { points, cpus, memory, agentsKnown } }: { now: Now }) {
  const last = points.at(-1)!
  const ats = points.map(point => point.at)
  const busy = whole((last.agents + last.other) / cpus)
  const agentsBusy = Math.min(busy, whole(last.agents / cpus))
  const used = whole((last.agentsMemory + last.otherMemory) / memory)
  const agentsUsed = Math.min(used, whole(last.agentsMemory / memory))
  const waiting = Math.round(last.waiting)
  const layers = (other: number[], agents: number[]): Layer[] => (agentsKnown ? [{ tone: 'other', name: 'everything else', values: other }, { tone: 'agents', name: 'your agents', values: agents }] : [{ tone: 'agents', name: 'in use', values: other }])
  const wanted = Math.max(...points.map(point => point.agents + point.other + point.waiting))
  return (
    <Part className="grid gap-x-8 gap-y-6 @2xl:grid-cols-2">
      <Used
        name="CPU"
        all={cpus === 1 ? '1 CPU' : `${cpus} CPUs`}
        used={`${busy}% busy`}
        legend={[...shares(agentsKnown, busy, agentsBusy), ...(waiting > 0 ? [{ tone: 'waiting' as const, words: `${waiting} ${waiting === 1 ? 'task' : 'tasks'} waiting` }] : [])]}
      >
        <AreaGraph
          ats={ats}
          spanMs={SPAN_MS}
          layers={[...layers(points.map(point => point.other), points.map(point => point.agents)), { tone: 'waiting', name: 'waiting', values: points.map(point => point.waiting) }]}
          limit={cpus}
          limitWords={cpus === 1 ? 'The CPU' : `All ${cpus} CPUs`}
          max={Math.max(cpus * HEADROOM, Math.min(cpus * MOST, wanted * 1.05))}
          say={value => String(Math.round(value * 10) / 10)}
          label={`CPU over the last hour. Now ${busy}% busy${agentsKnown ? `, ${agentsBusy}% by your agents` : ''}, ${waiting} tasks waiting`}
        />
      </Used>
      <Used name="Memory" all={formatBytes(memory)} used={`${used}% used`} legend={shares(agentsKnown, used, agentsUsed)}>
        <AreaGraph
          ats={ats}
          spanMs={SPAN_MS}
          layers={layers(points.map(point => (agentsKnown ? point.otherMemory : point.otherMemory + point.agentsMemory)), points.map(point => point.agentsMemory))}
          limit={memory}
          limitWords={`All ${formatBytes(memory)}`}
          max={memory * HEADROOM}
          say={formatBytes}
          label={`Memory over the last hour. Now ${used}% used${agentsKnown ? `, ${agentsUsed}% by your agents` : ''}`}
        />
      </Used>
    </Part>
  )
}

/** The sessions using the most now, each a link to its page: its share of all the CPUs, and its memory. */
function Sessions({ now: { sessions, more } }: { now: Now }) {
  const host = useModuleHost()
  if (sessions.length === 0) return null
  const row = 'col-span-full grid grid-cols-subgrid items-center gap-x-4'
  const figures = (cpu: number, memory: number) => (
    <>
      <span aria-hidden className="hidden h-1.5 rounded-full bg-foreground/8 @lg:block">
        <span className="block h-full rounded-full bg-info" style={{ width: `${Math.min(100, cpu * 100)}%` }} />
      </span>
      <span className="text-right tabular-nums @max-lg:col-start-3">{whole(cpu)}%</span>
      <span className="text-right tabular-nums">{formatBytes(memory)}</span>
    </>
  )
  return (
    <Part className="grid grid-cols-[minmax(0,1fr)_0_auto_auto] gap-y-2.5 @lg:grid-cols-[minmax(0,1fr)_10rem_auto_auto]">
      <div className={row}>
        <h3 className="col-span-2 font-medium">Sessions using the most now</h3>
        <span className="text-right text-xs text-muted-foreground">CPU</span>
        <span className="text-right text-xs text-muted-foreground">Memory</span>
      </div>
      <ul aria-label="Sessions using the most now" className="contents">
        {sessions.map(({ id, projectId = NO_PROJECT, projectName, name, cpu, memory }) => (
          <li key={id} className={row}>
            <span className="flex min-w-0 items-baseline gap-1.5 @max-lg:col-span-2">
              <a href={host.agentHref(projectId, id)} onClick={inPlace(() => host.openAgent(projectId, id))} className="focus-ring min-w-0 truncate rounded-sm hover:underline">
                {name}
              </a>
              {projectName !== undefined && <span className="shrink-0 text-xs text-faint-foreground">· {projectName}</span>}
            </span>
            {figures(cpu, memory)}
          </li>
        ))}
        {more.sessions > 0 && (
          <li className={`${row} text-muted-foreground`}>
            <span className="min-w-0 truncate @max-lg:col-span-2">{more.sessions === 1 ? '1 more session' : `${more.sessions} more sessions`}</span>
            {figures(more.cpu, more.memory)}
          </li>
        )}
      </ul>
    </Part>
  )
}

/** The GPU and the disk, a line of figures: either only where it is known. */
function Others({ now: { gpu, disk } }: { now: Now }) {
  if (!gpu && !disk) return null
  return (
    <Part className="flex flex-wrap gap-x-8 gap-y-1 py-3">
      {gpu && (
        <p>
          <span className="font-medium">GPU</span>{' '}
          <span className="text-muted-foreground">
            {whole(gpu.busy)}% busy · {formatBytes(gpu.used)} of {formatBytes(gpu.total)} used
          </span>
        </p>
      )}
      {disk && (
        <p>
          <span className="font-medium">Disk</span>{' '}
          <span className="text-muted-foreground">
            {formatBytes(disk.free)} of {formatBytes(disk.total)} free
            {disk.reads !== undefined && disk.writes !== undefined && ` · reads ${formatBytes(disk.reads)}/s, writes ${formatBytes(disk.writes)}/s`}
          </span>
        </p>
      )}
    </Part>
  )
}

/** Its room while it is first read. */
function Shape() {
  return (
    <Card>
      <div className="px-4 py-3">
        <Skeleton className="h-5 w-1/2" />
      </div>
      <Part className="grid gap-x-8 gap-y-6 @2xl:grid-cols-2">
        <Skeleton className="h-52" />
        <Skeleton className="h-52" />
      </Part>
    </Card>
  )
}

export function ComputerCard() {
  const host = useModuleHost()
  const { value, state, failing } = usePolled<Now | null>(() => server(host).now({}), null, EVERY_MS, [], { remember: 'computer-resources:now' })
  return (
    <PanelGroup bare title="This computer">
      <PartDescription>How much of this computer your agents use, and whether it is powerful enough for them</PartDescription>
      {/* No look yet, OpenAgent just started: as while it is read. */}
      <Slot of={{ value, state: value === null ? 'unknown' : state, ...(failing !== undefined ? { failing } : {}) }} shape={<Shape />} className="@container">
        {now =>
          now && (
            <Card>
              <VerdictLine
                verdict={now.verdict}
                action={
                  <PageLink href={host.pageHref('computer')} onOpen={() => host.openPage('computer')}>
                    Past months
                  </PageLink>
                }
              />
              <Graphs now={now} />
              <Sessions now={now} />
              <Others now={now} />
            </Card>
          )
        }
      </Slot>
    </PanelGroup>
  )
}
