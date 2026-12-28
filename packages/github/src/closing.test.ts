import '../../../scripts/only-by-test-node.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closedIssues, closingOnlyOnOwnLines } from './closing.js'

const written = (text: string): string => closingOnlyOnOwnLines(text).text

test('closing words in a sentence close nothing: the body of #2892 said it does not close #2861, and closed it', () => {
  const body = 'The fix is not known to cure it, so this does not close #2861.\n\nCloses tickets/2026-12-18_jump.md'
  const { text, changed } = closingOnlyOnOwnLines(body)
  assert.equal(text, 'The fix is not known to cure it, so this does not close issue #2861.\n\nCloses tickets/2026-12-18_jump.md')
  assert.deepEqual(changed, ['close #2861'])
  assert.deepEqual([closedIssues(body), closedIssues(text)], [[{ number: 2861 }], []])
  assert.deepEqual(closingOnlyOnOwnLines(text), { text, changed: [] }, 'nothing is left to change')

  assert.equal(written('Fixes #12 only in part.'), 'Fixes issue #12 only in part.')
  assert.equal(written('It fixes: #12 and resolved o/r#13, not closes https://github.com/o/r/issues/14 yet'), 'It fixes: issue #12 and resolved issue o/r#13, not closes issue https://github.com/o/r/issues/14 yet')
  // A sentence wrapped right before, or within, its closing words.
  assert.equal(written('So this does not\nclose #12.'), 'So this does not\nclose issue #12.')
  assert.equal(written('So this does not close\n#12.'), 'So this does not close\nissue #12.')
})

test('a line of its own closes its issues, and what closes none is left as it is', () => {
  for (const text of ['Closes #12', 'Fixed.\r\n\r\nCloses tickets/a.md\r\nCloses #12\r\n', '- Fixes #12, closes #13.', 'Fixes #12 and closes #13', 'Closes: https://github.com/o/r/issues/12', 'For #12: see #13', 'the enclosed #12', 'write `close #12` to close it', '```\nthis does not close #12\n```']) {
    assert.deepEqual(closingOnlyOnOwnLines(text), { text, changed: [] })
  }
})

test('the issues closing words name, with their repository where they say it', () => {
  assert.deepEqual(closedIssues('Closes #9\nFixes: https://github.com/o/r/issues/11\ncloses other/repo#3, see #4'), [{ number: 9 }, { repo: 'o/r', number: 11 }, { repo: 'other/repo', number: 3 }])
})
