import { afterEach, beforeEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ModuleHostContext, forgetRemembered } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import { columnsOf, ComputerPage } from './ComputerPage.js'
import type { Day, Past } from './calls.js'
import { reason } from './VerdictLine.js'

// The page of the past months, from what the server part's `past` says of them.

/** `count` days up to 30 December 2026. */
const days = (count: number, given: Partial<Day> = {}): Day[] =>
  Array.from({ length: count }, (_, at) => {
    const date = new Date(2026, 11, 30 - (count - 1 - at), 12)
    return { day: [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-'), atOnce: 1, ...given }
  })
const verdict = { enough: true, cpuShort: 0, memoryShort: 0, short: 0 }

function show(past: Past) {
  render(
    <ModuleHostContext.Provider value={fakeHost('@openagt/computer-resources', { callComputer: async () => ({ ok: true, output: past }) })}>
      <ComputerPage />
    </ModuleHostContext.Provider>,
  )
}

beforeEach(() => forgetRemembered())
afterEach(cleanup)

test('a bar a day, the first of each month named; a few days have room before them; many are a bar a week', () => {
  const two = columnsOf(days(35))
  expect([two.length, two[0]!.mark, two.filter(column => column.mark).map(column => column.title)]).toEqual([35, 'Nov', ['November 26', 'December 1']])
  const few = columnsOf(days(2))
  expect([few.length, few[0]!.days, few.at(-1)!.title]).toEqual([30, [], 'December 30'])
  const weeks = columnsOf(days(250))
  expect([weeks.length, weeks.at(-1)!.title, weeks.at(-1)!.days.length, weeks[0]!.days.length]).toEqual([36, 'December 24 to December 30', 7, 5])
  expect(columnsOf(days(400))[0]!.title).toBe('November 26, 2025')
})

test('the page: the computer, the verdict, and three graphs, each day said under the pointer', async () => {
  const measured = { short: 0.31, agents: 0.6, other: 0.12 }
  show({ cpus: 29, memory: 39 * 1024 ** 3, agentsKnown: true, verdict, days: [...days(31).slice(0, 30), { ...days(1)[0]!, atOnce: 12, measured }] })
  expect(await screen.findByText('29 CPUs · 39 GB memory')).toBeTruthy()
  expect(screen.getByText('The computer is powerful enough to run your agents')).toBeTruthy()
  // The last bar: the pointer at the right end of a graph 100 wide.
  const at = (name: string, clientX: number): string => {
    const graph = within(screen.getByRole('region', { name })).getByRole('img').parentElement!
    graph.getBoundingClientRect = () => new DOMRect(0, 0, 100, 96)
    fireEvent.pointerMove(graph, { clientX })
    return within(graph).getByRole('tooltip').textContent!
  }
  expect(at('Time work had to wait for a free CPU, or memory ran short', 99)).toBe('December 3031% of the time')
  expect(at('How much of the CPU is in use', 99)).toBe('December 3060% your agents12% everything else')
  expect(at('Agents at work at once', 99)).toBe('December 3012 agents')
  // A day before anything was measured has its agents alone.
  expect(at('How much of the CPU is in use', 0)).toBe('November 30')
  expect(at('Agents at work at once', 0)).toBe('November 301 agent')
})

test('the page always says whether the computer is powerful enough: what by on its (i) when it is, and that it is still measured', async () => {
  const past: Past = { cpus: 29, memory: 39 * 1024 ** 3, agentsKnown: true, verdict, days: days(1) }
  show({ ...past, verdict: { enough: true, since: '2026-12-28T12:00:00.000Z', cpuShort: 0.004, memoryShort: 0, short: 0.004 } })
  expect(await screen.findByText('The computer is powerful enough to run your agents')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Since December 28, work had to wait for a free CPU less than 1% of the time your agents were at work' })).toBeTruthy()
  cleanup()
  forgetRemembered()
  show({ ...past, verdict: { cpuShort: 0, memoryShort: 0, short: 0 } })
  expect(await screen.findByText('Still measuring whether the computer is powerful enough')).toBeTruthy()
  cleanup()
  forgetRemembered()
  show({ ...past, verdict: { enough: false, cpuShort: 0.31, memoryShort: 0, short: 0.31 } })
  expect(await screen.findByText('We recommend a more powerful computer')).toBeTruthy()
})

test('why: what is under 1% is not named', () => {
  const said = (cpuShort: number, memoryShort: number, short: number) => reason({ cpuShort, memoryShort, short })
  expect(said(0.31, 0.002, 0.312)).toBe('In the last 30 days, work had to wait for a free CPU 31% of the time your agents were at work')
  expect(said(0, 0.2, 0.2)).toBe('In the last 30 days, memory ran short 20% of the time your agents were at work')
  expect(said(0.08, 0.07, 0.15)).toBe('In the last 30 days, work had to wait for a free CPU, or memory ran short, 15% of the time your agents were at work')
  expect(said(0, 0, 0)).toBe('In the last 30 days, work had to wait for a free CPU 0% of the time your agents were at work')
})
