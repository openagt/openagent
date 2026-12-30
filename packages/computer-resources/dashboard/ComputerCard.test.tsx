import { afterEach, beforeEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ModuleHostContext, forgetRemembered } from '@openagt/ui/module'
import { fakeHost } from '@openagt/ui/module/testing'
import type { Now, Point } from './calls.js'
import { ComputerCard } from './ComputerCard.js'

// The Overview's card of this computer, from what the server part's `now` says of it.

const GB = 1024 ** 3
const AT = Date.parse('2026-12-30T15:00:00Z')
const point = (given: Partial<Point> = {}): Point => ({ at: AT, agents: 0, other: 0, waiting: 0, agentsMemory: 0, otherMemory: 0, ...given })
const NOW: Now = {
  cpus: 29,
  memory: 39 * GB,
  points: [point({ at: AT - 30_000 }), point({ agents: 24.4, other: 4.3, waiting: 38, agentsMemory: 16.5 * GB, otherMemory: 9.1 * GB })],
  agentsKnown: true,
  sessions: [
    { id: 's1', projectId: 'p1', projectName: 'shop', name: 'Split the checkout tests', cpu: 0.42, memory: 6.4 * GB },
    { id: 's2', name: 'No project of its own', cpu: 0.27, memory: 5.2 * GB },
  ],
  more: { sessions: 2, cpu: 0.05, memory: 2 * GB },
  gpu: { busy: 0.34, used: 2 * GB, total: 12 * GB },
  disk: { total: 969 * GB, free: 203 * GB, reads: 13.7 * 1024 ** 2, writes: 18.8 * 1024 ** 2 },
  verdict: { enough: false, cpuShort: 0.31, memoryShort: 0, short: 0.31 },
}

function show(now: Now | null) {
  const host = fakeHost('@openagt/computer-resources', { callComputer: async () => ({ ok: true, output: now }) })
  render(
    <ModuleHostContext.Provider value={host}>
      <ComputerCard />
    </ModuleHostContext.Provider>,
  )
  return host
}
const words = (element: HTMLElement): string => element.textContent!.replace(/\s+/g, ' ')

beforeEach(() => forgetRemembered())
afterEach(cleanup)

test("a computer that is too slow: the recommendation and why, the agents' share apart, and the work that waits", async () => {
  show(NOW)
  expect(await screen.findByText('We recommend a more powerful computer')).toBeTruthy()
  expect(screen.getByText('In the last 30 days, work had to wait for a free CPU 31% of the time your agents were at work')).toBeTruthy()
  const cpu = screen.getByRole('region', { name: 'CPU' })
  expect(within(cpu).getByText('99% busy')).toBeTruthy()
  expect(within(cpu).getAllByRole('listitem').map(words)).toEqual(['84% your agents', '15% everything else', '38 tasks waiting'])
  expect(within(cpu).getByRole('img', { name: 'CPU over the last hour. Now 99% busy, 84% by your agents, 38 tasks waiting' })).toBeTruthy()
  const memory = screen.getByRole('region', { name: 'Memory' })
  expect(within(memory).getByText('66% used')).toBeTruthy()
  expect(within(memory).getAllByRole('listitem').map(words)).toEqual(['42% your agents', '24% everything else'])
})

test('the sessions using the most, each a link to its page, the others together; the GPU and the disk', async () => {
  const host = show(NOW)
  const rows = within(await screen.findByRole('list', { name: 'Sessions using the most now' })).getAllByRole('listitem')
  expect(rows.map(words)).toEqual(['Split the checkout tests· shop42%6.4 GB', 'No project of its own27%5.2 GB', '2 more sessions5%2 GB'])
  fireEvent.click(within(rows[0]!).getByRole('link'))
  expect(host.openAgent).toHaveBeenLastCalledWith('p1', 's1')
  fireEvent.click(within(rows[1]!).getByRole('link'))
  expect(host.openAgent).toHaveBeenLastCalledWith('session', 's2')
  expect(screen.getByText(/34% busy/).textContent).toBe('34% busy · 2 GB of 12 GB used')
  expect(screen.getByText(/203 GB of/).textContent).toBe('203 GB of 969 GB free · reads 14 MB/s, writes 19 MB/s')
  fireEvent.click(screen.getByRole('link', { name: 'Past months' }))
  expect(host.openPage).toHaveBeenCalledWith('computer')
})

test('a computer that is powerful enough says so, and what by on its (i); one not measured for long says that', async () => {
  show({ ...NOW, points: [point({ agents: 5 })], verdict: { enough: true, since: '2026-12-28T12:00:00.000Z', cpuShort: 0.004, memoryShort: 0, short: 0.004 } })
  expect(await screen.findByText('The computer is powerful enough to run your agents')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Since December 28, work had to wait for a free CPU less than 1% of the time your agents were at work' })).toBeTruthy()
  expect(screen.queryByText(/waiting/)).toBeNull()
  cleanup()
  forgetRemembered()
  show({ ...NOW, verdict: { cpuShort: 0, memoryShort: 0, short: 0 } })
  expect(await screen.findByText('Still measuring whether the computer is powerful enough')).toBeTruthy()
})

test("where it is not known whose a process is, nothing is said to be the agents'; with no GPU, no disk and no session, none is named", async () => {
  const { gpu: _gpu, disk: _disk, ...rest } = NOW
  show({ ...rest, agentsKnown: false, sessions: [], more: { sessions: 0, cpu: 0, memory: 0 }, points: [point({ other: 14.5 })] })
  const cpu = await screen.findByRole('region', { name: 'CPU' })
  expect(within(cpu).getByText('50% busy')).toBeTruthy()
  expect(within(cpu).queryAllByRole('listitem')).toEqual([])
  expect(screen.queryByText(/your agents \d|GPU|Disk|Sessions using/)).toBeNull()
})

test("time nothing was measured in is left empty, and says so; an update's restart leaves no such time", async () => {
  // Measured from 55 to 53 min ago, and for the last 9 minutes, but for a restart 8 min ago.
  const minutes = [55, 54, 53, 9, 8.6, 7, 6, 5, 4, 3, 2, 1, 0]
  show({ ...NOW, points: minutes.map(ago => point({ at: AT - ago * 60_000, other: 2.9 })) })
  const cpu = await screen.findByRole('region', { name: 'CPU' })
  // The first 5 minutes have no room for the words.
  expect(within(cpu).getAllByText('Not measured').length).toBe(1)
  const graph = within(cpu).getByRole('img').parentElement!
  // Its line is in two parts: before the empty time, and after it.
  expect([...graph.querySelectorAll('path[fill="none"]')].map(path => path.getAttribute('d')!.split('M').length - 1)).toEqual([2])
  graph.getBoundingClientRect = () => new DOMRect(0, 0, 60, 112)
  const at = (minutesAgo: number): string => {
    fireEvent.pointerMove(graph, { clientX: 60 - minutesAgo })
    return within(graph).getByRole('tooltip').textContent!
  }
  expect([58, 54, 30, 8, 0].map(at)).toEqual(['58 min ago: not measured', '54 min ago0 waiting0 your agents2.9 everything else', '30 min ago: not measured', '9 min ago0 waiting0 your agents2.9 everything else', 'Now0 waiting0 your agents2.9 everything else'])
})

test('while nothing was measured yet, it is loading', async () => {
  show(null)
  expect(await screen.findByText('Loading…')).toBeTruthy()
})
