import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { DesignError } from './design.js'
import { handEdit, handEditOf, handTargetOf, type HandTarget } from './hand.js'

// A board as an agent writes one: its own formatting, a comment, an entity, a list with no closing tags.
const BOARD = `<!doctype html>
<html>
<head><title>Pay</title><style>.btn { color: red }</style></head>
<body>
  <!-- the bar -->
  <header class="bar">
    <h1>Your   orders</h1>
    <a class="btn" href="#" style="color: red; padding: 4px">Pay &amp; go</a>
  </header>
  <ul>
    <li>One
    <li>Two <b>bold</b>
    <li>Three
  </ul>
</body>
</html>
`
const h1: HandTarget = { path: [0, 0], tag: 'h1', said: 'Your orders' }
const link: HandTarget = { path: [0, 1], tag: 'a', said: 'Pay & go' }

test("an element's words are changed in the board's file, and nothing else in it", () => {
  const next = handEdit(BOARD, h1, { kind: 'words', text: 'Orders <2026> & more\nsecond line' })
  assert.equal(next, BOARD.replace('<h1>Your   orders</h1>', '<h1>Orders &lt;2026&gt; &amp; more<br>second line</h1>'))
  // An element with no closing tag in the file: its words end where the next one starts.
  assert.equal(handEdit(BOARD, { path: [1, 0], tag: 'li', said: 'One' }, { kind: 'words', text: 'First' }), BOARD.replace('<li>One\n    <li>Two', '<li>First<li>Two'))
  // One that holds elements would lose them.
  assert.throws(() => handEdit(BOARD, { path: [1, 1], tag: 'li', said: 'Two bold' }, { kind: 'words', text: 'x' }), /holds more than words/)
})

test("an element's own CSS is written as its style: changed, added, or taken away", () => {
  assert.equal(handEdit(BOARD, link, { kind: 'style', css: 'color: blue;\n  font-weight: 600' }), BOARD.replace('style="color: red; padding: 4px"', 'style="color: blue; font-weight: 600"'))
  assert.equal(handEdit(BOARD, h1, { kind: 'style', css: 'font-family: "Inter"' }), BOARD.replace('<h1>', '<h1 style="font-family: &quot;Inter&quot;">'))
  assert.equal(handEdit(BOARD, link, { kind: 'style', css: '  ' }), BOARD.replace(' style="color: red; padding: 4px"', ''))
  assert.equal(handEdit(BOARD, h1, { kind: 'style', css: '' }), BOARD)
})

test("a link's address is written as its href; another element takes none", () => {
  assert.equal(handEdit(BOARD, link, { kind: 'link', href: '/menu?a=1&b="2"' }), BOARD.replace('href="#"', 'href="/menu?a=1&amp;b=&quot;2&quot;"'))
  assert.equal(handEdit(BOARD.replace(' href="#"', ''), link, { kind: 'link', href: '#menu' }), BOARD.replace('<a class="btn" href="#"', '<a href="#menu" class="btn"'))
  assert.throws(() => handEdit(BOARD, h1, { kind: 'link', href: '#x' }), /Only a link takes an address/)
  assert.deepEqual(handEditOf({ kind: 'link', href: ' #menu ' }), { kind: 'link', href: '#menu' })
  assert.equal(handEditOf({ kind: 'link', href: 'JavaScript:alert(1)' }), undefined)
})

test('an element is moved among the children of its parent: their texts change places, the rest stays', () => {
  const moved = handEdit(BOARD, { path: [1, 2], tag: 'li', said: 'Three' }, { kind: 'move', to: 0 })
  assert.equal(moved, BOARD.replace('<li>One\n    <li>Two <b>bold</b>\n    <li>Three\n  ', '<li>Three\n  <li>One\n    <li>Two <b>bold</b>\n    '))
  // The header after the list: the comment and the spaces between stay where they were.
  const swapped = handEdit(BOARD, { path: [0], tag: 'header', said: 'Your orders Pay & go' }, { kind: 'move', to: 9 })
  assert.match(swapped, /<body>\n  <!-- the bar -->\n  <ul>[\s\S]*<\/ul>\n  <header class="bar">[\s\S]*<\/header>\n<\/body>/)
  assert.equal(swapped.length, BOARD.length)
  assert.equal(handEdit(BOARD, h1, { kind: 'move', to: 0 }), BOARD, 'where it is already')
})

test('an element not in the file as the page drew it is not written over: another tag, other words, no such place', () => {
  const refuses = (target: HandTarget) => assert.throws(() => handEdit(BOARD, target, { kind: 'words', text: 'x' }), (err: unknown) => err instanceof DesignError && /not in its file as it is drawn/.test(err.message))
  refuses({ ...h1, tag: 'h2' })
  refuses({ ...h1, said: 'Your invoices' })
  refuses({ path: [0, 5], tag: 'h1', said: 'Your orders' })
  refuses({ path: [4], tag: 'div', said: '' })
  // A table's body the browser makes up is nowhere in the file.
  assert.throws(() => handEdit('<table><tr><td>x</td></tr></table>', { path: [0, 0], tag: 'tbody', said: 'x' }, { kind: 'style', css: 'color: red' }), DesignError)
  assert.equal(handEdit('<table><tr><td>x</td></tr></table>', { path: [0, 0, 0, 0], tag: 'td', said: 'x' }, { kind: 'words', text: 'y' }), '<table><tr><td>y</td></tr></table>')
})

test('what a page sends is checked: an edit of a kind, an element by a path of numbers', () => {
  assert.deepEqual(handEditOf({ kind: 'words', text: 'x', more: 1 }), { kind: 'words', text: 'x' })
  assert.deepEqual(handEditOf({ kind: 'move', to: 2 }), { kind: 'move', to: 2 })
  assert.equal(handEditOf({ kind: 'move', to: -1 }), undefined)
  assert.equal(handEditOf({ kind: 'script', text: 'x' }), undefined)
  assert.equal(handEditOf({ kind: 'style', css: 'x'.repeat(20_001) }), undefined)
  assert.deepEqual(handTargetOf({ path: [0, 1], tag: 'a', said: '  Pay   &  go ' }), { path: [0, 1], tag: 'a', said: 'Pay & go' })
  assert.equal(handTargetOf({ path: [0, '1'], tag: 'a', said: '' }), undefined)
  assert.equal(handTargetOf({ path: [], tag: 'a', said: '' }), undefined)
  assert.equal(handTargetOf({ path: [0], tag: 'A onclick', said: '' }), undefined)
})
