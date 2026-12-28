import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { appendQueueEntry, insertQueueEntry, parseQueueEntries, parseQueueSections, removeQueueEntry } from './queue.js'

test('parseQueueEntries reads open list items and skips checked, blank and prose lines', () => {
  const md = ['# Backlog', '', 'Some prose about the backlog.', '- [ ] fix the login redirect', '- [x] already done', '- [X] also done', '- plain bullet entry', '* star bullet entry', '2. numbered entry', '- [ ]   ', '-    '].join('\n')
  assert.deepEqual(parseQueueEntries(md), ['fix the login redirect', 'plain bullet entry', 'star bullet entry', 'numbered entry'])
})

test('the priority sections need no parser support: headings are skipped, so a sorted file drains in priority order', () => {
  const md = ['## Priority 10 (critical — act immediately)', '- restore checkout', '', '## Priority 9', '- flaky auth test', '', '## Priority 5', '- tidy the config loader', '', '## Priority 0 (only if capacity)', '- rename the legacy flag'].join('\n')
  assert.deepEqual(parseQueueEntries(md), ['restore checkout', 'flaky auth test', 'tidy the config loader', 'rename the legacy flag'])
})

test('parseQueueSections gives each open entry the priority of its section, none before any section or under another heading', () => {
  const md = ['# Backlog', '', '- before any section', '', '## Priority 10 (critical — act immediately)', '- restore checkout', '- [x] already restored', '', '## priority 5', '', '- [ ] tidy the config loader', 'prose in the section', '', '## Notes', '- not ranked', '', '## Priority 0', '- rename the legacy flag'].join('\n')
  assert.deepEqual(parseQueueSections(md), [
    { entry: 'before any section' },
    { entry: 'restore checkout', priority: 10 },
    { entry: 'tidy the config loader', priority: 5 },
    { entry: 'not ranked' },
    { entry: 'rename the legacy flag', priority: 0 },
  ])
  // The same entries, in the same order, as the plain read.
  assert.deepEqual(parseQueueSections(md).map(p => p.entry), parseQueueEntries(md))
  assert.deepEqual(parseQueueSections(''), [])
})

test('removeQueueEntry deletes the named open entry and nothing else', () => {
  const md = '- first\n- [ ] second\n- [x] done already\n- plain bullet\n'
  assert.equal(removeQueueEntry(md, 'first'), '- [ ] second\n- [x] done already\n- plain bullet\n')
  assert.equal(removeQueueEntry(md, 'second'), '- first\n- [x] done already\n- plain bullet\n')
  // An entry nobody has any more changes nothing; a checked line is not an open entry.
  assert.equal(removeQueueEntry(md, 'gone'), md)
  assert.equal(removeQueueEntry(md, 'done already'), md)
})

test('appendQueueEntry writes a plain bullet at the end', () => {
  assert.equal(appendQueueEntry('', 'x'), '- x\n')
  assert.equal(appendQueueEntry('- a', 'x'), '- a\n- x\n')
  assert.equal(appendQueueEntry('- a\n', 'x'), '- a\n- x\n')
})

test('a queued entry lands in its own priority section, not at the end of the file', () => {
  const md = ['# Backlog', '', '## Priority 7', '', '- an important thing', '', '## Priority 2', '', '- someday', ''].join('\n')
  const out = insertQueueEntry(md, 'a medium thing', 5)
  assert.match(out, /## Priority 5\n\n- a medium thing/)
  assert.ok(out.indexOf('an important thing') < out.indexOf('a medium thing'))
  assert.ok(out.indexOf('a medium thing') < out.indexOf('someday'))
})

test('an entry joins the section it belongs to when there already is one', () => {
  const md = ['## Priority 5', '', '- first', '', '## Priority 2', '', '- later', ''].join('\n')
  const out = insertQueueEntry(md, 'second', 5)
  assert.match(out, /- first\n- second/)
  assert.equal(out.match(/## Priority 5/g)?.length, 1)
})

test('a file with no priority sections gets one above its own headings; prose alone gets a section', () => {
  const md = ['# Backlog', '', 'Some prose.', '', '## MVP v1', '', '- dogfooding', ''].join('\n')
  const out = insertQueueEntry(md, 'queued thing', 5)
  assert.ok(out.indexOf('queued thing') < out.indexOf('dogfooding'))
  assert.ok(out.startsWith('# Backlog\n\nSome prose.\n'), 'the intro stays at the top')
  assert.deepEqual(parseQueueEntries(out), ['queued thing', 'dogfooding'])
  assert.match(insertQueueEntry('# Backlog\n\nSome prose.\n', 'queued thing', 5), /## Priority 5\n\n- queued thing\n$/)
})

test('an entry that outranks everything goes first; one outranked by everything goes last, in its own section', () => {
  const first = insertQueueEntry(['## Priority 2', '', '- someday', ''].join('\n'), 'urgent thing', 9)
  assert.ok(first.indexOf('urgent thing') < first.indexOf('someday'))
  const last = insertQueueEntry(['## Priority 9', '', '- urgent thing', ''].join('\n'), 'someday', 2)
  assert.ok(last.indexOf('urgent thing') < last.indexOf('someday'))
  assert.match(last, /## Priority 2\n\n- someday/)
})

test('a section heading with the format\'s own gloss is still matched', () => {
  const out = insertQueueEntry(['## Priority 10 (critical)', '', '- the fire', ''].join('\n'), 'another fire', 10)
  assert.equal(out.match(/## Priority 10/g)?.length, 1)
  assert.match(out, /- the fire\n- another fire/)
})
