import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { boardShort, boundsOf, choicesOf, DesignError, designFileAt, designFolderAt, isDesignFolder, parseDesign, pickedOption, putsIn, statusWords } from './design.js'

test("a design's folder is <yyyy-mm-dd>_<slug>, and its files a board's HTML or design.json beside it", () => {
  assert.ok(isDesignFolder('2026-12-11_checkout-page'))
  for (const wrong of ['checkout-page', '2026-12-11_', '2026-12-11_Checkout', '2026-12-11_a--b', '../2026-12-11_a']) assert.ok(!isDesignFolder(wrong), wrong)
  assert.deepEqual(designFileAt('2026-12-11_a/design.json'), { folder: '2026-12-11_a', file: 'design.json' })
  assert.deepEqual(designFileAt('2026-12-11_a/b.html'), { folder: '2026-12-11_a', file: 'b.html' })
  for (const wrong of ['2026-12-11_a/notes.md', '2026-12-11_a/sub/b.html', '2026-12-11_a/../b.html', 'designs/2026-12-11_a/b.html']) assert.equal(designFileAt(wrong), undefined, wrong)
  assert.equal(designFolderAt('2026-12-11_a/'), '2026-12-11_a')
  assert.equal(designFolderAt('2026-12-11_a/b.html'), undefined)
})

test('the chat finds the design files a command line puts, however the agent writes it', () => {
  assert.deepEqual(putsIn("designs put 2026-12-11_a/design.json <<'EOF'\n{}\nEOF"), [{ folder: '2026-12-11_a', file: 'design.json' }])
  assert.deepEqual(putsIn('cd /x && designs put 2026-12-11_a/a.html < /tmp/a.html; designs put "2026-12-11_a/b.html" < b.html'), [
    { folder: '2026-12-11_a', file: 'a.html' },
    { folder: '2026-12-11_a', file: 'b.html' },
  ])
  // As a session wrote it: the folder set once, then named by it.
  assert.deepEqual(putsIn('cd /repo && D=2026-12-12_simple-landing-page && cat > /tmp/d.json <<\'EOF\'\n{}\nEOF\ndesigns put $D/design.json < /tmp/d.json >/dev/null && for f in a b; do designs put "${D}/$f.html" < /tmp/$f.html; done'), [
    { folder: '2026-12-12_simple-landing-page', file: 'design.json' },
  ])
  assert.deepEqual(putsIn('designs put $NOWHERE/design.json'), [], 'a name it never set')
  assert.deepEqual(putsIn('designs list'), [])
  assert.deepEqual(putsIn('mydesigns put 2026-12-11_a/a.html'), [], 'only the designs command')
})

test('a design.json is read with its boards placed and sized where it leaves them out, and said wrong in words', () => {
  const design = parseDesign(JSON.stringify({ title: ' Checkout ', boards: [{ file: 'a.html', title: 'A · One column' }, { file: 'b.html', w: 390, h: 844 }, { file: 'c.html', x: 0, y: 1000, w: 100, h: 100 }] }))
  assert.equal(design.title, 'Checkout')
  assert.equal(design.status, 'open')
  assert.deepEqual(
    design.boards.map(board => [board.file, board.title, board.x, board.y, board.w, board.h]),
    [
      ['a.html', 'A · One column', 0, 0, 1280, 800],
      ['b.html', 'b', 1400, 0, 390, 844],
      ['c.html', 'c', 0, 1000, 100, 100],
    ],
  )
  assert.deepEqual(boundsOf(design.boards), { x: 0, y: 0, w: 1790, h: 1100 })
  for (const [json, said] of [
    ['nope', /no JSON/],
    ['{"boards":[]}', /title/],
    ['{"title":"x"}', /boards/],
    ['{"title":"x","boards":[{"file":"../a.html"}]}', /HTML file/],
    ['{"title":"x","boards":[{"file":"a.html"},{"file":"a.html"}]}', /two boards/],
    ['{"title":"x","status":"picked","boards":[{"file":"a.html"}]}', /names the option picked/],
    ['{"title":"x","picked":"b.html","boards":[{"file":"a.html"}]}', /none of the design/],
    ['{"title":"x","boards":[{"file":"a.html"}],"options":[{"id":"a","board":"z.html"}]}', /one of the design's boards/],
    ['{"title":"x","boards":[{"file":"a.html"}],"options":[{"id":"a","board":"a.html"},{"id":"a","board":"a.html"}]}', /two options/],
  ] as const)
    assert.throws(() => parseDesign(json), (err: unknown) => err instanceof DesignError && said.test(err.message), json)
})

test("a design's badge says where it stands, a board by its letter", () => {
  const boards = [
    { file: 'a.html', title: 'A · One column', x: 0, y: 0, w: 1, h: 1 },
    { file: 'd.html', title: 'Card and rows', x: 0, y: 0, w: 1, h: 1 },
  ]
  assert.equal(statusWords({ status: 'open', boards }), 'Open')
  assert.equal(statusWords({ status: 'picked', picked: 'a.html', boards }), 'Picked A')
  assert.equal(statusWords({ status: 'picked', picked: 'd.html', boards }), 'Picked Card and rows', 'a title with no letter is said whole')
  assert.equal(statusWords({ status: 'built', pr: 'https://github.com/o/r/pull/2727', boards }), 'Built · #2727')
  assert.equal(statusWords({ status: 'built', boards }), 'Built')
  assert.equal(boardShort({ title: 'Today' }), 'Today')
})

test('a design may name its options, sections of one page each shown in a state of it, and a board may be a responsive page', () => {
  const design = parseDesign(
    JSON.stringify({
      title: 'Pay',
      status: 'picked',
      picked: 'b',
      boards: [{ file: 'page.html', title: 'The page', page: true }, { file: 'today.html', title: 'Today' }],
      options: [
        { id: 'a', title: 'A · Tabs on top', board: 'page.html', state: 'a' },
        { id: 'b', title: 'B · Floating card', board: 'page.html', state: 'b-dark' },
      ],
    }),
  )
  assert.equal(design.boards[0]!.page, true)
  assert.equal(design.boards[1]!.page, undefined)
  assert.deepEqual(choicesOf(design).map(option => [option.id, option.board, option.state]), [
    ['a', 'page.html', 'a'],
    ['b', 'page.html', 'b-dark'],
  ])
  assert.equal(pickedOption(design)?.title, 'B · Floating card')
  assert.equal(statusWords(design), 'Picked B')
  // Without options, the boards are the options, by their files.
  assert.deepEqual(choicesOf({ boards: design.boards }).map(option => option.id), ['page.html', 'today.html'])
  // One board alone: an option needs no board named.
  assert.equal(parseDesign(JSON.stringify({ title: 'x', boards: [{ file: 'p.html' }], options: [{ id: 'a' }] })).options?.[0]?.board, 'p.html')
})
