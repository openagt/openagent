import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { FIX_CHECK_ASK, FIX_COMMENT_ASK, FIX_CONFLICT_ASK, actionsJobOf, checksArgs, checksGoing, failedLog, fixText, parseChecks, redChecksLine } from './checks.js'

// The checks of a repository's open pull requests and their conflicts, every one's in one read, and the words a red check and a conflict are told to a session in.

const NEVER = '0001-01-01T00:00:00Z'
const run = (name: string, status: string, conclusion: string, startedAt = '2026-12-11T10:00:00Z', completedAt = NEVER) => ({ __typename: 'CheckRun', name, status, conclusion, startedAt, completedAt, detailsUrl: `https://github.com/o/r/actions/runs/1/job/${name.length}` })

test("one read for every open request's checks, with its head commit and its conflict, of the project's repository or of another by its name", () => {
  assert.deepEqual(checksArgs(), ['pr', 'list', '--state', 'open', '--limit', '50', '--json', 'url,headRefName,headRefOid,baseRefName,mergeable,statusCheckRollup'])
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

test('jobs of the same name in two workflows are two checks, each said with its workflow; one queued again after it passed is waiting', () => {
  const checks = (...statusCheckRollup: object[]) => parseChecks([{ url: 'https://github.com/o/r/pull/1', statusCheckRollup }])[0]!.checks.map(check => [check.name, check.state])
  const of = (workflowName: string, check: object) => ({ ...check, workflowName })
  assert.deepEqual(checks(of('CI', run('test', 'COMPLETED', 'FAILURE', '2026-12-11T10:00:00Z')), of('Docs', run('test', 'COMPLETED', 'SUCCESS', '2026-12-11T10:05:00Z')), of('CI', run('lint', 'COMPLETED', 'SUCCESS'))), [['CI / test', 'failed'], ['Docs / test', 'passed'], ['lint', 'passed']])
  for (const again of [run('test', 'QUEUED', '', NEVER), { ...run('test', 'QUEUED', ''), startedAt: undefined }]) assert.deepEqual(checks(of('CI', run('test', 'COMPLETED', 'SUCCESS')), of('CI', again)), [['test', 'waiting']])
  assert.deepEqual(checks(of('CI', run('test', 'QUEUED', '', NEVER)), of('CI', run('test', 'COMPLETED', 'SUCCESS'))), [['test', 'waiting']])
})

test("a request's head commit and branch; one GitHub says it cannot merge conflicts with the branch it goes into; one it is still working out does not", () => {
  const read = parseChecks([
    { url: 'https://github.com/o/r/pull/1', headRefName: 'agent-a', headRefOid: 'abc', baseRefName: 'main', mergeable: 'CONFLICTING', statusCheckRollup: [] },
    { url: 'https://github.com/o/r/pull/2', headRefName: 'agent-b', headRefOid: 'def', baseRefName: 'main', mergeable: 'UNKNOWN' },
    { url: 'https://github.com/o/r/pull/3', baseRefName: 'main', mergeable: 'MERGEABLE' },
  ])
  assert.deepEqual(read, [
    { url: 'https://github.com/o/r/pull/1', head: 'abc', branch: 'agent-a', checks: [], conflictsWith: 'main' },
    { url: 'https://github.com/o/r/pull/2', head: 'def', branch: 'agent-b', checks: [] },
    { url: 'https://github.com/o/r/pull/3', checks: [] },
  ])
})

test("a red check in /reply's words: one by its page, several each by theirs", () => {
  assert.equal(redChecksLine([{ name: 'test', url: 'https://x/1' }]), 'The check "test" failed (https://x/1).')
  assert.equal(redChecksLine([{ name: 'test' }]), 'The check "test" failed (no link).')
  assert.equal(redChecksLine([{ name: 'a', url: 'https://x/1' }, { name: 'b', url: 'https://x/2' }, { name: 'c' }]), 'The checks "a" (https://x/1), "b" (https://x/2) and "c" (no link) failed.')
})

test("what a session is told to fix its request's failed checks: the request, each check in /reply's words with its log, and what /reply's skill asks", () => {
  const text = fixText({ number: 12, url: 'https://github.com/o/r/pull/12' }, true, {
    failed: [
      { name: 'test', url: 'https://github.com/o/r/actions/runs/1/job/2', log: 'FAIL cart.test.ts\n```js\nexpect(1).toBe(2)\n```' },
      { name: 'vercel', url: 'https://vercel.com/1' },
    ],
  })
  assert.equal(
    text,
    [
      'On your pull request #12 (https://github.com/o/r/pull/12):',
      '- The check "test" failed (https://github.com/o/r/actions/runs/1/job/2).',
      '  Its log:',
      '',
      '````',
      'FAIL cart.test.ts',
      '```js',
      'expect(1).toBe(2)',
      '```',
      '````',
      '- The check "vercel" failed (https://vercel.com/1).',
      '',
      FIX_CHECK_ASK,
      FIX_COMMENT_ASK,
    ].join('\n'),
  )
  assert.match(fixText({ number: 12, url: 'https://github.com/o/r/pull/12' }, false, { failed: [{ name: 'test' }] }), /^On pull request #12 /)
})

test("what a session is told to fix its request's conflict: the conflict first, in /reply's words, and what /reply's skill asks of a conflict, then of its red checks", () => {
  const pr = { number: 12, url: 'https://github.com/o/r/pull/12' }
  assert.equal(
    fixText(pr, true, { conflictsWith: 'main', failed: [] }),
    [
      'On your pull request #12 (https://github.com/o/r/pull/12):',
      '- It conflicts with main, which moved since.',
      '',
      'A conflict with the base branch: merge the base branch into your branch, resolve it, and push. Never rebase and never force a push. A conflict you cannot resolve with confidence: leave it for a person.',
      FIX_COMMENT_ASK,
    ].join('\n'),
  )
  const both = fixText(pr, true, { conflictsWith: 'main', failed: [{ name: 'test', url: 'https://x/1' }] }).split('\n')
  assert.deepEqual(both.slice(1, 3), ['- It conflicts with main, which moved since.', '- The check "test" failed (https://x/1).'])
  assert.deepEqual(both.slice(-3), [FIX_CONFLICT_ASK, FIX_CHECK_ASK, FIX_COMMENT_ASK], 'what to do of each, then how to say it, once')
})

test("a failed GitHub Actions job's log, its failed steps', without the job's and the step's names, the times and the colours; none for another app's check or a log gh cannot read", async () => {
  assert.deepEqual(actionsJobOf('https://github.com/o/r/actions/runs/123/job/456'), { repo: 'o/r', job: '456' })
  assert.equal(actionsJobOf('https://vercel.com/o/r/1'), undefined)
  const url = 'https://github.com/o/r/actions/runs/123/job/456'
  const asked: string[][] = []
  const gh = async (args: string[]) => {
    asked.push(args)
    return ['\uFEFF2026-12-11T10:00:00.1234567Z one', '2026-12-11T10:00:01.1234567Z ', '2026-12-11T10:00:02.1234567Z \u001b[31mtwo\u001b[39m\r'].map(line => `test\tRun tests\t${line}\n`).join('') + '\n'
  }
  assert.equal(await failedLog(url, '/repo', gh), 'one\n\ntwo')
  assert.deepEqual(asked, [['run', 'view', '--repo', 'o/r', '--job', '456', '--log-failed']])
  assert.equal(await failedLog('https://vercel.com/1', '/repo', gh), undefined)
  assert.equal(await failedLog(url, '/repo', async () => Promise.reject(new Error('log not found'))), undefined)
  assert.equal(await failedLog(url, '/repo', async () => '\n'), undefined)
})

test("while other jobs of its run go on, gh has no log of a failed job's failed steps: the whole job's is read, and named as the whole log", async () => {
  const url = 'https://github.com/o/r/actions/runs/123/job/456'
  const asked: string[][] = []
  const gh = async (args: string[]) => {
    asked.push(args)
    if (args[0] === 'run') throw new Error('run 123 is still in progress; logs will be available when it is complete')
    return '\uFEFF2026-12-11T10:00:00.1234567Z one\r\n2026-12-11T10:00:01.1234567Z \u001b[31ma\tb\tc\u001b[39m\r\n'
  }
  assert.equal(await failedLog(url, '/repo', gh), 'one\na\tb\tc')
  assert.deepEqual(asked.at(-1), ['api', '--allow-escape-sequences', 'repos/o/r/actions/jobs/456/logs'])
  assert.equal(await failedLog(url, '/repo', gh, 6), '(Characters left out here: 4. The whole log: gh api --allow-escape-sequences repos/o/r/actions/jobs/456/logs)\na\tb\tc')
})

test('a failed job\'s log is handed whole up to the limit; of a longer one its end, from the start of a line, after what says how much is left out and how to read it all', async () => {
  const url = 'https://github.com/o/r/actions/runs/123/job/456'
  const log = async () => 'first\nsecond\nthird\n'
  const said = 'The whole log: gh run view --repo o/r --job 456 --log-failed)'
  assert.equal(await failedLog(url, '/repo', log, 18), 'first\nsecond\nthird')
  for (const limit of [17, 12]) assert.equal(await failedLog(url, '/repo', log, limit), `(Characters left out here: 6. ${said}\nsecond\nthird`)
  assert.equal(await failedLog(url, '/repo', log, 3), `(Characters left out here: 15. ${said}\nird`, 'a last line longer than the limit')
  const long = `Ping the reviewer\n${'x'.repeat(100)}\n`.repeat(100)
  assert.equal(await failedLog(url, '/repo', async () => long), long.trimEnd(), 'over 60 lines, and whole')
})
