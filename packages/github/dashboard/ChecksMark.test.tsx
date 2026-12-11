import { afterEach, describe, expect, test, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { PullRequestCheck } from '@openagt/hooks'
import { fakeHost, renderWithHost } from '@openagt/ui/module/testing'
import { ChecksCard, ChecksMark, checksSum, checkTime, checksWords, prSum } from './ChecksMark.js'
import { RunPrLabels } from './RunPrLabels.js'

// The mark of a pull request's conflict or checks after its number, and its hover.

afterEach(cleanup)

const URL = 'https://github.com/o/r/pull/7'
const RUN = { projectId: 'p', agentId: 'a1', working: false }
const check = (name: string, state: PullRequestCheck['state'], more: Partial<PullRequestCheck> = {}): PullRequestCheck => ({ name, state, ...more })
const RUNNING = [check('lint', 'passed'), check('types', 'passed'), check('build', 'skipped'), check('test', 'running'), check('e2e', 'running'), check('deploy', 'waiting'), check('docs', 'waiting')]
const FAILED = [check('test', 'failed', { url: 'https://github.com/o/r/actions/runs/1/job/2' }), ...Array.from({ length: 6 }, (_, i) => check(`ok ${i}`, 'passed'))]

describe('how the checks stand together', () => {
  test('running: how many of them ended; all passed (a skipped one too); one failed, whatever still runs; none, no mark', () => {
    expect(checksSum(RUNNING)).toEqual({ kind: 'running', ended: 3, total: 7 })
    expect(checksSum([check('a', 'passed'), check('b', 'skipped')])).toEqual({ kind: 'passed', total: 2 })
    expect(checksSum([check('a', 'failed'), check('b', 'running')])).toEqual({ kind: 'failed', failed: 1, total: 2 })
    expect(checksSum([])).toBeUndefined()
    expect(checksSum(undefined)).toBeUndefined()
    expect(checksWords({ kind: 'running', ended: 3, total: 7 })).toBe('Checks running: 3 of 7 done')
    expect(checksWords({ kind: 'passed', total: 7 })).toBe('All 7 checks passed')
    expect(checksWords({ kind: 'failed', failed: 2, total: 7 })).toBe('2 checks failed')
  })

  test('the worst problem wins: a conflict, whatever its checks say, then a failed check, then running, then passed', () => {
    expect(prSum({ checks: FAILED, conflictsWith: 'main' })).toEqual({ kind: 'conflict', base: 'main', checks: { kind: 'failed', failed: 1, total: 7 } })
    expect(prSum({ conflictsWith: 'main' })).toEqual({ kind: 'conflict', base: 'main', checks: undefined })
    expect(prSum({ checks: FAILED })).toEqual({ kind: 'failed', failed: 1, total: 7 })
    expect(prSum({})).toBeUndefined()
    expect(checksWords({ kind: 'conflict', base: 'main', checks: undefined })).toBe("Can't merge: conflicts with main")
  })

  test('each check with its state and how long: passed 45s, running 3m since it started, waiting', () => {
    const now = Date.parse('2026-12-11T10:05:00Z')
    expect(checkTime(check('a', 'passed', { startedAt: '2026-12-11T10:00:00Z', endedAt: '2026-12-11T10:00:45Z' }), now)).toBe('passed 45s')
    expect(checkTime(check('a', 'running', { startedAt: '2026-12-11T10:02:00Z' }), now)).toBe('running 3m')
    expect(checkTime(check('a', 'waiting'), now)).toBe('waiting')
    expect(checkTime(check('a', 'failed'), now)).toBe('failed')
  })
})

describe('the mark', () => {
  test("after the request's number: a link to its checks on GitHub, named by how they stand; the ring fills as far as they ended", () => {
    const { container } = render(<ChecksMark {...RUN} pr={{ number: 7, url: URL, state: 'open', checks: RUNNING }} />)
    const link = screen.getByRole('link', { name: 'Checks running: 3 of 7 done, on GitHub' })
    expect(link.getAttribute('href')).toBe(`${URL}/checks`)
    expect(link.getAttribute('target')).toBe('_blank')
    const arc = container.querySelectorAll('circle')[1]!
    const around = 2 * Math.PI * 5.25
    expect(arc.getAttribute('stroke-dasharray')).toBe(`${(around * 3) / 7} ${around}`)
  })

  test('passed: a green check; failed: a red x; no checks, or a request merged or closed: no mark', () => {
    render(<ChecksMark {...RUN} pr={{ number: 7, url: URL, checks: [check('a', 'passed')] }} />)
    expect(screen.getByRole('link').querySelector('svg')!.getAttribute('class')).toContain('text-success')
    cleanup()
    render(<ChecksMark {...RUN} pr={{ number: 7, url: URL, checks: FAILED }} />)
    expect(screen.getByRole('link', { name: '1 check failed, on GitHub' }).querySelector('svg')!.getAttribute('class')).toContain('text-danger')
    cleanup()
    for (const pr of [{ checks: [] }, {}, { state: 'merged' as const, checks: RUNNING }, { state: 'closed' as const, checks: FAILED }]) {
      const { container } = render(<ChecksMark {...RUN} pr={{ number: 7, url: URL, ...pr }} />)
      expect(container.innerHTML).toBe('')
      cleanup()
    }
  })

  test('a conflict: an amber "!", over green checks or none, a link to the request, whose page says it', () => {
    for (const checks of [[check('a', 'passed')], undefined]) {
      render(<ChecksMark {...RUN} pr={{ number: 7, url: URL, state: 'open', checks, conflictsWith: 'main' }} />)
      const link = screen.getByRole('link', { name: "Can't merge: conflicts with main, on GitHub" })
      expect(link.getAttribute('href')).toBe(URL)
      expect(link.querySelector('svg')!.getAttribute('class')).toContain('text-warning')
      cleanup()
    }
    render(<RunPrLabels prs={[{ number: 7, url: URL, state: 'open', conflictsWith: 'main' }]} run={RUN} />)
    expect(screen.getAllByRole('link').map(link => link.getAttribute('aria-label'))).toEqual(['PR #7 open, on GitHub', "Can't merge: conflicts with main, on GitHub"])
  })

  test("under the message box, the request's label holds its number's link, then its checks' own", () => {
    render(<RunPrLabels prs={[{ number: 7, url: URL, state: 'open', checks: RUNNING }]} run={RUN} />)
    expect(screen.getAllByRole('link').map(link => link.getAttribute('aria-label'))).toEqual(['PR #7 open, on GitHub', 'Checks running: 3 of 7 done, on GitHub'])
    expect(screen.getAllByRole('link')[0]!.closest('[data-pr-url]')?.getAttribute('data-pr-url')).toBe(URL)
  })
})

describe('the hover', () => {
  /** A host whose server part says who fixes the failed check, and takes the press. */
  const hostSaying = (help: { reply: boolean; asked: boolean }, pressed: { ok: boolean; error?: string } = { ok: true }) => {
    const call = vi.fn(async (_projectId: string, name: string) => ({ ok: true as const, output: name === 'checksHelp' ? help : pressed }))
    return { host: fakeHost('@openagt/github', { call }), call }
  }
  const sumOf = (checks: PullRequestCheck[]) => checksSum(checks)!

  test('running: each check with its state and time, and the way to them on GitHub', () => {
    const { host } = hostSaying({ reply: false, asked: false })
    renderWithHost(<ChecksCard {...RUN} pr={{ number: 7, url: URL, checks: RUNNING }} sum={sumOf(RUNNING)} />, host)
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['lintpassed', 'typespassed', 'buildskipped', 'testrunning', 'e2erunning', 'deploywaiting', 'docswaiting'])
    expect(screen.getByRole('link', { name: 'Open checks on GitHub' }).getAttribute('href')).toBe(`${URL}/checks`)
  })

  test('one failed, /reply off or not the agent’s own: only the failed ones, how many passed, and the press that asks the session to fix it', async () => {
    const { host, call } = hostSaying({ reply: false, asked: false })
    renderWithHost(<ChecksCard {...RUN} pr={{ number: 7, url: URL, checks: FAILED }} sum={sumOf(FAILED)} />, host)
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['testfailed'])
    expect(screen.getByText('6 passed')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open the failed check' }).getAttribute('href')).toBe('https://github.com/o/r/actions/runs/1/job/2')
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the agent to fix it' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('p', 'fixPr', { agentId: 'a1', url: URL }))
  })

  const PASSED = Array.from({ length: 7 }, (_, i) => check(`ok ${i}`, 'passed'))
  const conflictOf = (checks: PullRequestCheck[]) => prSum({ checks, conflictsWith: 'main' })!

  test("a conflict: why it can't merge, the conflict, then the checks: all passed in one row; or the failed ones and how many passed", async () => {
    const { host, call } = hostSaying({ reply: false, asked: false })
    renderWithHost(<ChecksCard {...RUN} pr={{ number: 7, url: URL, checks: PASSED, conflictsWith: 'main' }} sum={conflictOf(PASSED)} />, host)
    expect(screen.getByText("Can't merge: conflicts with main")).toBeTruthy()
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Conflicts with main', 'All 7 checks passed'])
    expect(screen.getByRole('link', { name: 'Open the pull request on GitHub' }).getAttribute('href')).toBe(URL)
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the agent to fix it' }))
    await waitFor(() => expect(call).toHaveBeenCalledWith('p', 'fixPr', { agentId: 'a1', url: URL }))
    cleanup()
    renderWithHost(<ChecksCard {...RUN} pr={{ number: 7, url: URL, checks: FAILED, conflictsWith: 'main' }} sum={conflictOf(FAILED)} />, hostSaying({ reply: false, asked: false }).host)
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Conflicts with main', 'testfailed'])
    expect(screen.getByText('6 passed')).toBeTruthy()
  })

  test('a conflict, /reply on, on the agent’s own request: it says /reply hands it the conflict', async () => {
    renderWithHost(<ChecksCard {...RUN} pr={{ number: 7, url: URL, checks: PASSED, conflictsWith: 'main' }} sum={conflictOf(PASSED)} />, hostSaying({ reply: true, asked: false }).host)
    expect(await screen.findByText('The agent fixes it: /reply hands it the conflict.')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  test('/reply on, on the agent’s own request: no press, it says /reply hands it the check; once the session works, Fixing…', async () => {
    const { host } = hostSaying({ reply: true, asked: false })
    const { rerender } = renderWithHost(<ChecksCard {...RUN} pr={{ number: 7, url: URL, checks: FAILED }} sum={sumOf(FAILED)} />, host)
    expect(await screen.findByText('The agent fixes it: /reply hands it the failed check.')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    rerender(<ChecksCard {...RUN} working pr={{ number: 7, url: URL, checks: FAILED }} sum={sumOf(FAILED)} />)
    expect(await screen.findByText('Fixing…')).toBeTruthy()
  })

  test('the session working on something else: no press, and nothing said; asked here, Fixing…', async () => {
    const { host } = hostSaying({ reply: false, asked: false })
    renderWithHost(<ChecksCard {...RUN} working pr={{ number: 7, url: URL, checks: FAILED }} sum={sumOf(FAILED)} />, host)
    await waitFor(() => expect(host.call).toHaveBeenCalled())
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByText('Fixing…')).toBeNull()
    cleanup()
    const asked = hostSaying({ reply: false, asked: true })
    renderWithHost(<ChecksCard {...RUN} working pr={{ number: 7, url: URL, checks: FAILED }} sum={sumOf(FAILED)} />, asked.host)
    expect(await screen.findByText('Fixing…')).toBeTruthy()
  })

  test('a press refused says why', async () => {
    const { host } = hostSaying({ reply: false, asked: false }, { ok: false, error: 'The session is working: it fixes one thing at a time.' })
    renderWithHost(<ChecksCard {...RUN} pr={{ number: 7, url: URL, checks: FAILED }} sum={sumOf(FAILED)} />, host)
    fireEvent.click(await screen.findByRole('button', { name: 'Ask the agent to fix it' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The session is working: it fixes one thing at a time.')
  })
})
