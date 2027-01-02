import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isPidAlive } from '@openagt/agent-driver'
import { FOUND_MAX, TRY_TIMEOUT_MS } from './names.js'
import { checkFailure, checkFound, eachItems, FOUND_OPENING, isDue, lastRunValue, resumeText, RESUMED_OPENING, RESUMED_OPENING_OWN, runCheck, tryCheck } from './check.js'

test('a check reads the time it is given as $LAST_RUN, run through the shell at the repository root', async () => {
  const printed = await runCheck(process.cwd(), 'printf "%s|%s|%s" "$LAST_RUN" "$(basename "$PWD")" "$HOME"', 10_000, '2026-10-09T10:00:00Z')
  // The rest of the environment comes along: a check needs its PATH, its HOME and its logins.
  assert.deepEqual(printed, { ok: true, stdout: `2026-10-09T10:00:00Z|${process.cwd().split('/').at(-1)}|${process.env['HOME']}`, stderr: '' })
  // One that runs out of its time says so, whatever it had printed; one that fails says its own error.
  assert.deepEqual(await runCheck(process.cwd(), 'echo half; echo oops >&2; sleep 5', 300, 'x'), { ok: false, stdout: 'half\n', stderr: 'it took longer than 0.3 seconds' })
  assert.deepEqual(await runCheck(process.cwd(), 'echo oops >&2; exit 3', 10_000, 'x'), { ok: false, stdout: '', stderr: 'oops\n' })
})

test('a check that runs out of its time ends with everything it started: a program at the end of a pipe is not left running', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'scheduler-check-'))
  try {
    const said = await runCheck(dir, "sh -c 'echo $$ > pid; exec sleep 60' | cat", 1_000, 'x')
    assert.deepEqual(said, { ok: false, stdout: '', stderr: 'it took longer than 1 seconds' })
    const pid = Number(await readFile(join(dir, 'pid'), 'utf8'))
    assert.ok(pid > 0)
    for (const by = Date.now() + 5_000; isPidAlive(pid) && Date.now() < by; ) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(isPidAlive(pid), false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/** The time the check was given, which a cut output names. */
const SINCE = '2026-10-09T10:00:00Z'

test('what a session is handed of its check: the opening words, then what the check printed without its outer blank lines and without NUL characters', () => {
  assert.equal(checkFound('\n[{"number": 12}]\n', SINCE), `${FOUND_OPENING}\n[{"number": 12}]`)
  assert.equal(FOUND_OPENING, 'The scheduler starts this command because its check printed what is below. It says why this session started; what the work is, the command says.')
  assert.equal(checkFound('a.md\0b.md\0', SINCE), `${FOUND_OPENING}\na.mdb.md`, 'a command-line argument can hold no NUL')
})

test('a long output is cut at the end of the last whole line that fits, mid-line when its first line alone is too long, and a last line says how much was printed', () => {
  assert.equal(checkFound('y'.repeat(FOUND_MAX), SINCE), `${FOUND_OPENING}\n${'y'.repeat(FOUND_MAX)}`, 'exactly the limit is whole')
  const oneLine = 'x'.repeat(FOUND_MAX + 500)
  assert.equal(checkFound(oneLine, SINCE), `${FOUND_OPENING}\n${'x'.repeat(FOUND_MAX)}\n(cut: the check printed ${FOUND_MAX + 500} characters, these are the first ${FOUND_MAX}; it asked what is new since ${SINCE})`)
  // Lines of eleven characters with their line end: the limit falls inside line 727, which is left out whole.
  const lines = Array.from({ length: 1000 }, (_, i) => `"t-${String(i).padStart(5, '0')}",`).join('\n')
  const handed = checkFound(lines, SINCE).split('\n')
  assert.equal(handed[0], FOUND_OPENING)
  assert.equal(handed.at(-2), '"t-00726",', 'the last line shown is a whole one')
  assert.equal(handed.at(-1), `(cut: the check printed ${lines.length} characters, these are the first 7996; it asked what is new since ${SINCE})`)
  // A line that ends exactly at the limit is whole, and is kept.
  const exact = `${'a'.repeat(3999)}\n${'b'.repeat(4000)}\n${'c'.repeat(50)}`
  assert.equal(checkFound(exact, SINCE), `${FOUND_OPENING}\n${'a'.repeat(3999)}\n${'b'.repeat(4000)}\n(cut: the check printed 8051 characters, these are the first ${FOUND_MAX}; it asked what is new since ${SINCE})`)
})

test('the time a check is given: UTC to the whole second, the fraction dropped and never rounded up', () => {
  assert.equal(lastRunValue('2026-10-09T10:00:00.000Z'), '2026-10-09T10:00:00Z')
  assert.equal(lastRunValue('2026-10-09T10:00:00.999Z'), '2026-10-09T10:00:00Z', 'a thing of that same second is found twice rather than never')
  assert.equal(lastRunValue('2026-10-09T13:00:00+03:00'), '2026-10-09T10:00:00Z')
})

test('due is a check whose JSON is not empty; a non-JSON answer is due by its text', () => {
  assert.equal(isDue('["- [x](tickets/a.md)"]'), true)
  assert.equal(isDue('[]'), false)
  assert.equal(isDue('{}'), false)
  assert.equal(isDue('{"open": 1}'), true)
  assert.equal(isDue('null'), false)
  assert.equal(isDue('false'), false)
  assert.equal(isDue('true'), true)
  assert.equal(isDue('""'), false)
  assert.equal(isDue(''), false)
  assert.equal(isDue('   \n'), false)
  assert.equal(isDue('three entries'), true)
})

test('the items an automation with each printed: each session with its words, a session named twice once with both; each new session with what it is for and its branch, named twice once with both; nothing for no work; why for anything else', () => {
  assert.deepEqual(eachItems('[{"session":"r1","text":" one "},{"session":"r2","text":"two"},{"session":"r1","text":"three"}]\n'), { resumes: [{ session: 'r1', text: 'one\n\nthree' }, { session: 'r2', text: 'two' }], starts: [] })
  assert.deepEqual(eachItems('[{"for":"issue 5","text":"a"},{"for":"pr 6","text":"b","branch":" fix "},{"for":"issue 5","text":"c"},{"session":"r1","text":"d"}]'), {
    resumes: [{ session: 'r1', text: 'd' }],
    starts: [{ for: 'issue 5', text: 'a\n\nc' }, { for: 'pr 6', text: 'b', branch: 'fix' }],
  })
  // The first branch named holds, a later item's for the same thing too.
  assert.deepEqual(eachItems('[{"for":"pr 6","text":"a"},{"for":"pr 6","text":"b","branch":"fix"},{"for":"pr 6","text":"c","branch":"other"}]'), { resumes: [], starts: [{ for: 'pr 6', text: 'a\n\nb\n\nc', branch: 'fix' }] })
  // Whose words a session to resume is: kept while every one of an item named twice is the same person's.
  assert.deepEqual(eachItems('[{"for":"issue 5","text":"a","by":"rom"},{"for":"issue 5","text":"b","by":"Rom"},{"session":"r1","text":"c","by":"rom"},{"session":"r1","text":"d","by":"dani"}]'), {
    resumes: [{ session: 'r1', text: 'c\n\nd' }],
    starts: [{ for: 'issue 5', text: 'a\n\nb', by: 'rom' }],
  })
  // A new session two people called for at once is the first's, as their guest when they are one.
  assert.deepEqual(eachItems('[{"for":"issue 5","text":"a","by":"eve","guest":true},{"for":"issue 5","text":"b","by":"rom"}]'), { resumes: [], starts: [{ for: 'issue 5', text: 'a\n\nb', by: 'eve', guest: true }] })
  assert.deepEqual(eachItems('[{"for":"issue 5","text":"a","by":"rom"},{"for":"issue 5","text":"b","by":"eve","guest":true}]'), { resumes: [], starts: [{ for: 'issue 5', text: 'a\n\nb', by: 'rom' }] })
  assert.equal(typeof eachItems('[{"for":"issue 5","text":"a","by":"two words"}]'), 'string', 'by is a username')
  for (const nothing of ['', '[]', 'null']) assert.deepEqual(eachItems(nothing), { resumes: [], starts: [] })
  assert.equal(eachItems('r1'), 'the check printed no JSON')
  assert.equal(eachItems('{"session":"r1","text":"x"}'), 'the check printed no list')
  const odd = 'an item of the list is no { "session": "<id>", "text": "…" } and no { "for": "<what>", "text": "…" }, with "branch" and "gitAccount" (a username) only beside "for", "by" a username and "direct": true beside either, and "guest": true, or "agent": true with "person" (a username), beside "for" and "by"'
  for (const item of ['{"session":"r1","text":""}', '{"session":7,"text":"x"}', '"r1"', '{"text":"x"}', '{"session":"r1","for":"issue 5","text":"x"}', '{"session":"r1","text":"x","branch":"fix"}', '{"for":"issue 5","text":"x","branch":""}', '{"session":"r1","text":"x","gitAccount":"octo"}', '{"for":"issue 5","text":"x","gitAccount":"two words"}', '{"for":"issue 5","text":"x","guest":true}', '{"for":"issue 5","text":"x","by":"rom","guest":"yes"}', '{"session":"r1","text":"x","by":"rom","guest":true}', '{"for":"issue 5","text":"x","agent":true}', '{"for":"issue 5","text":"x","by":"rom","person":"rom"}', '{"for":"issue 5","text":"x","by":"rom","agent":true,"guest":true}', '{"session":"r1","text":"x","by":"rom","agent":true}', '{"session":"r1","text":"x","direct":"yes"}']) assert.equal(eachItems(`[${item}]`), odd, item)
  // One named twice is a direct instruction when one of its items is: a comment beside a red check.
  assert.deepEqual(eachItems('[{"session":"r1","text":"a"},{"session":"r1","text":"b","direct":true},{"for":"issue 5","text":"c","direct":true},{"for":"issue 5","text":"d"},{"for":"issue 6","text":"e"}]'), {
    resumes: [{ session: 'r1', text: 'a\n\nb', direct: true }],
    starts: [{ for: 'issue 5', text: 'c\n\nd', direct: true }, { for: 'issue 6', text: 'e' }],
  })
  // The account a new session works as at the git host: one session for a thing as each account, a thread called as two accounts gets two (#2671).
  assert.deepEqual(eachItems('[{"for":"issue 5","text":"a","gitAccount":"dani-agent"},{"for":"issue 5","text":"b","gitAccount":"brillout-agent"},{"for":"issue 5","text":"c","gitAccount":"Dani-Agent"}]'), {
    resumes: [],
    starts: [{ for: 'issue 5', text: 'a\n\nc', gitAccount: 'Dani-Agent' }, { for: 'issue 5', text: 'b', gitAccount: 'brillout-agent' }],
  })
  // Whoever called is whose session it is, whichever agent's account they called by its name; as its guest, when they are none of this OpenAgent's people.
  assert.deepEqual(eachItems('[{"for":"issue 5","text":"a","by":"someone","guest":true},{"for":"issue 5","text":"b","by":"someone","guest":true}]'), { resumes: [], starts: [{ for: 'issue 5', text: 'a\n\nb', by: 'someone', guest: true }] })
  // One an agent's account started: whoever's added it, when the check knows.
  assert.deepEqual(eachItems('[{"for":"issue 5","text":"a","by":"rom-agent","agent":true,"person":"rom"}]'), { resumes: [], starts: [{ for: 'issue 5', text: 'a', by: 'rom-agent', agent: true, person: 'rom' }] })
  assert.deepEqual(eachItems('[{"for":"issue 5","text":"a","gitAccount":"dani-agent","by":"rom"}]'), { resumes: [], starts: [{ for: 'issue 5', text: 'a', gitAccount: 'dani-agent', by: 'rom' }] })
})

test("what a resumed session is told: its command, then the opening words and the check's words for it; an automation kept on this computer, its name, its text, then the same; long words are cut as a check's output is", () => {
  assert.equal(resumeText({ name: 'reply' }, 'Someone asked why.', '2026-10-19T10:00:00Z'), `/reply\n\n${RESUMED_OPENING}\nSomeone asked why.`)
  assert.equal(resumeText({ name: 'answer', text: 'Answer in two lines.' }, 'Someone asked why.', '2026-10-19T10:00:00Z'), `answer\n\nAnswer in two lines.\n\n${RESUMED_OPENING_OWN}\nSomeone asked why.`)
  assert.match(resumeText({ name: 'reply' }, 'x'.repeat(FOUND_MAX + 1), '2026-10-19T10:00:00Z'), /\(cut: the check printed 8001 characters, these are the first 8000; it asked what is new since 2026-10-19T10:00:00Z\)$/)
})

test('trying a check runs it once as a tick would, asking what is new since a day ago, and says what it printed and whether an agent would start; a check that fails says why in one line', async () => {
  const now = new Date('2026-10-09T10:00:00.400Z')
  const found = await tryCheck(process.cwd(), 'printf \'["since %s"]\' "$LAST_RUN"', now)
  assert.deepEqual(found, { lastRun: '2026-10-08T10:00:00Z', ran: true, due: true, printed: '["since 2026-10-08T10:00:00Z"]' })
  assert.deepEqual(await tryCheck(process.cwd(), 'echo "[]"', now), { lastRun: '2026-10-08T10:00:00Z', ran: true, due: false, printed: '[]' })
  assert.deepEqual(await tryCheck(process.cwd(), 'true', now), { lastRun: '2026-10-08T10:00:00Z', ran: true, due: false, printed: '' })
  const failed = await tryCheck(process.cwd(), 'echo half; echo first >&2; echo "no such thing" >&2; exit 3', now)
  assert.deepEqual(failed, { lastRun: '2026-10-08T10:00:00Z', ran: false, due: false, printed: 'half', error: 'no such thing' })
  const withoutJq = await tryCheck(process.cwd(), 'PATH=/nowhere; echo "[]" | jq length', now)
  assert.equal(withoutJq.error, 'it needs jq, which is not installed on this computer')
  // A long output is cut as a session is handed it, and says so.
  const long = await tryCheck(process.cwd(), 'unused', now, async () => ({ ok: true, stdout: 'y'.repeat(FOUND_MAX + 10), stderr: '' }))
  assert.equal(long.printed, `${'y'.repeat(FOUND_MAX)}\n(cut: the check printed ${FOUND_MAX + 10} characters, these are the first ${FOUND_MAX}; it asked what is new since 2026-10-08T10:00:00Z)`)
  // The check is the tick's own runner, with less time: a dashboard waits for the answer and gives up before a tick would.
  const seen: unknown[] = []
  await tryCheck('/repo', 'npx queue', now, async (...args) => (seen.push(args), { ok: true, stdout: '', stderr: '' }))
  assert.deepEqual(seen, [['/repo', 'npx queue', TRY_TIMEOUT_MS, '2026-10-08T10:00:00Z']])
  assert.ok(TRY_TIMEOUT_MS < 30_000, 'under the 30 seconds a dashboard gives a command')
  // A line that outlives its time says so, not the shell's own words; one that reads its input finds none and ends at once.
  const slow = await tryCheck(process.cwd(), 'sleep 5', now, runCheck, 300)
  assert.deepEqual(slow, { lastRun: '2026-10-08T10:00:00Z', ran: false, due: false, printed: '', error: 'it took longer than 0.3 seconds' })
  const reading = Date.now()
  assert.deepEqual(await tryCheck(process.cwd(), 'cat', now, runCheck, 5_000), { lastRun: '2026-10-08T10:00:00Z', ran: true, due: false, printed: '' })
  assert.ok(Date.now() - reading < 3_000, 'it did not wait out its time')
  // A very long last line of error is cut.
  const loud = await tryCheck(process.cwd(), 'unused', now, async () => ({ ok: false, stdout: '', stderr: `first\n${'e'.repeat(2000)}\n` }))
  assert.equal(loud.error, `${'e'.repeat(500)}…`)
})

test("a failed check says why in one line: the line that says it, not the last, which for npm names its log file; a package npm has not is said so", () => {
  const npm = [
    'npm error code E404',
    'npm error 404 Not Found - GET https://registry.npmjs.org/@openagt%2fgithub-auto-reply - Not found',
    'npm error 404',
    "npm error 404  '@openagt/github-auto-reply@0.1' is not in this registry.",
    'npm error 404',
    'npm error 404 Note that you can also install from a',
    'npm error 404 tarball, folder, http url, or git url.',
    'npm error A complete log of this session can be found in: /home/a/.npm/_logs/2026-12-03T10_00_00_000Z-debug-0.log',
  ].join('\n')
  assert.equal(checkFailure(npm), 'the package @openagt/github-auto-reply is not on npm')
  assert.equal(checkFailure('sh: 1: github-auto-reply: not found\n'), 'sh: 1: github-auto-reply: not found')
  // Without jq, whichever shell says so, and whatever went wrong after it for want of what it reads.
  for (const said of ['sh: 1: jq: not found\n', 'sh: line 1: jq: command not found\n', 'sh: 2: jq: not found\ngh: Variable $since was provided invalid value\n']) assert.equal(checkFailure(said), 'it needs jq, which is not installed on this computer')
  assert.equal(checkFailure('fetching\ngh: Bad credentials (HTTP 401) error\nretrying later\n'), 'gh: Bad credentials (HTTP 401) error')
  assert.equal(checkFailure('it took longer than 30 seconds'), 'it took longer than 30 seconds')
})
