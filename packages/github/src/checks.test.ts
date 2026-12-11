import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { actionsJobOf, checksArgs, checksGoing, failedLogTail, fixChecksText, parseChecks, redChecksLine } from './checks.js'

// The checks of a repository's open pull requests, every one's in one read, and the words a red check is told to a run in.

const NEVER = '0001-01-01T00:00:00Z'
const run = (name: string, status: string, conclusion: string, startedAt = '2026-12-11T10:00:00Z', completedAt = NEVER) => ({ __typename: 'CheckRun', name, status, conclusion, startedAt, completedAt, detailsUrl: `https://github.com/o/r/actions/runs/1/job/${name.length}` })

test("one read for every open request's checks, of the project's repository or of another by its name", () => {
  assert.deepEqual(checksArgs(), ['pr', 'list', '--state', 'open', '--limit', '50', '--json', 'url,statusCheckRollup'])
  assert.deepEqual(checksArgs('o/r').slice(0, 4), ['pr', 'list', '--repo', 'o/r'])
})

test('each check as it stands: waiting, running, passed, failed (cancelled and timed out too) or skipped; a commit status by its state; a time GitHub gives a check that never ran is none', () => {
  const [pr] = parseChecks([
    {
      url: 'https://github.com/o/r/pull/1',
      statusCheckRollup: [
        run('lint', 'COMPLETED', 'SUCCESS', '2026-12-11T10:00:00Z', '2026-12-11T10:01:00Z'),
        run('test', 'IN_PROGRESS', ''),
        run('e2e', 'QUEUED', '', NEVER),
        run('deploy', 'COMPLETED', 'CANCELLED', '2026-12-11T10:00:00Z', '2026-12-11T10:02:00Z'),
        run('docs', 'COMPLETED', 'SKIPPED', NEVER, NEVER),
        run('neutral', 'COMPLETED', 'NEUTRAL'),
        { __typename: 'StatusContext', context: 'ci/circle', state: 'PENDING', targetUrl: 'https://circleci.com/1' },
        { __typename: 'StatusContext', context: 'vercel', state: 'ERROR' },
        { __typename: 'StatusContext', context: 'netlify', state: 'SUCCESS' },
      ],
    },
  ])
  assert.deepEqual(
    pr!.checks.map(check => [check.name, check.state]),
    [['lint', 'passed'], ['test', 'running'], ['e2e', 'waiting'], ['deploy', 'failed'], ['docs', 'skipped'], ['neutral', 'skipped'], ['ci/circle', 'running'], ['vercel', 'failed'], ['netlify', 'passed']],
  )
  assert.deepEqual(pr!.checks[0], { name: 'lint', state: 'passed', startedAt: '2026-12-11T10:00:00Z', endedAt: '2026-12-11T10:01:00Z', url: 'https://github.com/o/r/actions/runs/1/job/4' })
  assert.equal(pr!.checks[1]!.endedAt, undefined, 'a running check has not ended')
  assert.deepEqual(pr!.checks[2], { name: 'e2e', state: 'waiting', url: 'https://github.com/o/r/actions/runs/1/job/3' })
  assert.equal(pr!.checks[6]!.url, 'https://circleci.com/1')
  assert.equal(checksGoing(pr!.checks), true)
  assert.equal(checksGoing(pr!.checks.filter(check => check.state !== 'running' && check.state !== 'waiting')), false)
})

test('a check run again is said once, as it ran last; a request with no checks has none; a row with no address is no request', () => {
  const read = parseChecks([
    { url: 'https://github.com/o/r/pull/1', statusCheckRollup: [run('test', 'COMPLETED', 'FAILURE', '2026-12-11T10:00:00Z'), run('test', 'IN_PROGRESS', '', '2026-12-11T10:05:00Z')] },
    { url: 'https://github.com/o/r/pull/2', statusCheckRollup: [] },
    { url: 'https://github.com/o/r/pull/3' },
    { statusCheckRollup: [run('x', 'COMPLETED', 'SUCCESS')] },
    null,
  ])
  assert.deepEqual(
    read.map(pr => [pr.url, pr.checks.map(check => check.state)]),
    [
      ['https://github.com/o/r/pull/1', ['running']],
      ['https://github.com/o/r/pull/2', []],
      ['https://github.com/o/r/pull/3', []],
    ],
  )
  assert.deepEqual(parseChecks('nope'), [])
})

test("a red check in /reply's words: one by its page, several each by theirs", () => {
  assert.equal(redChecksLine([{ name: 'test', url: 'https://x/1' }]), 'The check "test" failed (https://x/1).')
  assert.equal(redChecksLine([{ name: 'test' }]), 'The check "test" failed (no link).')
  assert.equal(redChecksLine([{ name: 'a', url: 'https://x/1' }, { name: 'b', url: 'https://x/2' }, { name: 'c' }]), 'The checks "a" (https://x/1), "b" (https://x/2) and "c" (no link) failed.')
})

test("what a run is told to fix its request's failed checks: the request, each check in /reply's words with the end of its log, and what /reply's skill asks", () => {
  const text = fixChecksText({ number: 12, url: 'https://github.com/o/r/pull/12' }, true, [
    { name: 'test', url: 'https://github.com/o/r/actions/runs/1/job/2', log: 'FAIL cart.test.ts\n```js\nexpect(1).toBe(2)\n```' },
    { name: 'vercel', url: 'https://vercel.com/1' },
  ])
  assert.equal(
    text,
    [
      'On your pull request #12 (https://github.com/o/r/pull/12):',
      '- The check "test" failed (https://github.com/o/r/actions/runs/1/job/2).',
      '  The end of its log:',
      '',
      '````',
      'FAIL cart.test.ts',
      '```js',
      'expect(1).toBe(2)',
      '```',
      '````',
      '- The check "vercel" failed (https://vercel.com/1).',
      '',
      'Read why it failed, fix it and push. One that fails for a reason outside your change: say so and leave it.',
    ].join('\n'),
  )
  assert.match(fixChecksText({ number: 12, url: 'https://github.com/o/r/pull/12' }, false, [{ name: 'test' }]), /^On pull request #12 /)
})

test("the end of a failed GitHub Actions job's log, its failed steps', without the job's and the step's names and the times; none for another app's check or a log gh cannot read", async () => {
  assert.deepEqual(actionsJobOf('https://github.com/o/r/actions/runs/123/job/456'), { repo: 'o/r', job: '456' })
  assert.equal(actionsJobOf('https://vercel.com/o/r/1'), undefined)
  const asked: string[][] = []
  const lines = Array.from({ length: 80 }, (_, i) => `test\tRun tests\t2026-12-11T10:00:${String(i % 60).padStart(2, '0')}.1234567Z line ${i}`)
  const gh = async (args: string[]) => {
    asked.push(args)
    return `${lines.join('\n')}\n\n`
  }
  const tail = await failedLogTail('https://github.com/o/r/actions/runs/123/job/456', '/repo', gh, 3)
  assert.equal(tail, 'line 77\nline 78\nline 79')
  assert.deepEqual(asked, [['run', 'view', '--repo', 'o/r', '--job', '456', '--log-failed']])
  assert.equal(await failedLogTail('https://vercel.com/1', '/repo', gh), undefined)
  assert.equal(await failedLogTail('https://github.com/o/r/actions/runs/1/job/2', '/repo', async () => Promise.reject(new Error('log not found'))), undefined)
})
