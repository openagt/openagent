import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { DesignError } from './design.js'
import { handEdit, handEditOf, handTargetOf, lineOf, type HandTarget } from './hand.js'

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
  assert.throws(() => handEdit(BOARD, { path: [1, 1], tag: 'li', said: 'Two bold' }, { kind: 'words', text: 'x' }), /contains more than text/)
})

test('a line of words is written with what is set among them, and nothing that runs: no script, no handler, no element a line does not hold', () => {
  const HERO = '<main>\n  <h1 class="hero">Baked before<br>the street <em>wakes up.</em></h1>\n  <a class="btn" href="#menu">See the menu <svg viewBox="0 0 8 8"><path d="M0 0h8"/></svg></a>\n  <div><p>One</p> two</div>\n  <p>Go <b onclick="go()">now</b></p>\n</main>'
  const hero: HandTarget = { path: [0, 0], tag: 'h1', said: 'Baked beforethe street wakes up.' }
  assert.equal(handEdit(HERO, hero, { kind: 'words', html: 'Baked early,<br>while the street <em>sleeps.</em>' }), HERO.replace('Baked before<br>the street <em>wakes up.</em>', 'Baked early,<br>while the street <em>sleeps.</em>'))
  // An icon among the words stays, its shapes with it.
  const button: HandTarget = { path: [0, 1], tag: 'a', said: 'See the menu' }
  assert.equal(handEdit(HERO, button, { kind: 'words', html: 'Our menu <svg viewBox="0 0 8 8"><path d="M0 0h8"></path></svg>' }), HERO.replace('See the menu <svg viewBox="0 0 8 8"><path d="M0 0h8"/></svg>', 'Our menu <svg viewBox="0 0 8 8"><path d="M0 0h8"></path></svg>'))
  // Whatever a page sends: what runs is taken out whole, a block is taken out with its words staying, a handler and a script's address go.
  assert.equal(lineOf('Hi <script>alert(1)</script><em onclick="x()" class="a">there</em><div>and <b>more</b></div><img src=x onerror=alert(1)><a href="java\tscript:alert(1)" title="t">go</a>'), 'Hi <em class="a">there</em>and <b>more</b><a title="t">go</a>')
  assert.equal(lineOf('<svg onload="x()"><script>x()</script><foreignObject><iframe src="x"></iframe></foreignObject><circle r="2" onclick="x()"></circle><a href="javascript:x()"><path d="M0 0"></path></a></svg>&lt;script&gt; &amp; text'), '<svg><circle r="2"></circle><a><path d="M0 0"></path></a></svg>&lt;script&gt; &amp; text')
  assert.equal(lineOf('<style>*{x:y}</style><iframe src="x"></iframe><span contenteditable="true" style="color: red">x</span>'), '<span style="color: red">x</span>')
  // An element that holds more than a line, or a handler of the board's own, is not typed over: it would lose it.
  assert.throws(() => handEdit(HERO, { path: [0, 2], tag: 'div', said: 'One two' }, { kind: 'words', html: 'x' }), /contains more than text/)
  assert.throws(() => handEdit(HERO, { path: [0, 3], tag: 'p', said: 'Go now' }, { kind: 'words', html: 'Go <b>later</b>' }), /contains more than text/)
  // Words alone are still not written over a line with things in it: they would be lost.
  assert.throws(() => handEdit(HERO, hero, { kind: 'words', text: 'x' }), /contains more than text/)
  assert.deepEqual(handEditOf({ kind: 'words', html: '<em>x</em>', text: 'x' }), { kind: 'words', html: '<em>x</em>' })
  assert.equal(handEditOf({ kind: 'words', html: 'x'.repeat(20_001) }), undefined)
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
  assert.throws(() => handEdit(BOARD, h1, { kind: 'link', href: '#x' }), /Only a link has an address/)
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
  const refuses = (target: HandTarget) => assert.throws(() => handEdit(BOARD, target, { kind: 'words', text: 'x' }), (err: unknown) => err instanceof DesignError && /Cannot edit this part by hand/.test(err.message))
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
