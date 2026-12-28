import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { resolveChromePath } from '@openagt/util-chrome'
import { boardSays, handOf, MAX_STATE, MAX_WORDS, pickedElement, withBridge } from './bridge.js'

test('the bridge goes first in the head, after the doctype, so the page keeps its mode and its scripts find designs.state', () => {
  const page = '<!doctype html><html><head><title>x</title></head><body></body></html>'
  const bridged = withBridge(page, 'a-240-dark')
  assert.ok(bridged.startsWith('<!doctype html><html><head><script data-designs-bridge>'))
  assert.match(bridged, /state: "a-240-dark"/)
  assert.ok(bridged.endsWith('<title>x</title></head><body></body></html>'))
  assert.ok(withBridge('<!DOCTYPE html><p>no head</p>', undefined).startsWith('<!DOCTYPE html><script data-designs-bridge>'))
  assert.ok(withBridge('<p>bare</p>', undefined).startsWith('<script data-designs-bridge>'))
  assert.match(withBridge('<head lang="en"></head>', undefined), /^<head lang="en"><script data-designs-bridge>/)
  // A state is the page's own words: it cannot close the script it is written in.
  assert.doesNotMatch(withBridge(page, '</script><script>alert(1)</script>'), /"<\/script>/)
})

test("what a board says is checked, a frame's message being anyone's", () => {
  assert.deepEqual(boardSays({ designs: 'state', state: 'b' }), { designs: 'state', state: 'b' })
  assert.deepEqual(boardSays({ designs: 'state', state: 'x'.repeat(500) }), { designs: 'state', state: 'x'.repeat(MAX_STATE) })
  assert.deepEqual(boardSays({ designs: 'size', w: 390, h: 2000 }), { designs: 'size', w: 390, h: 2000 })
  assert.deepEqual(boardSays({ designs: 'scroll', x: 0, y: 120 }), { designs: 'scroll', x: 0, y: 120 })
  const element = { label: 'button · Pay', selector: 'button#pay', rect: { x: 1, y: 2, w: 3, h: 4 } }
  assert.deepEqual(boardSays({ designs: 'at', ask: 3, element }), { designs: 'at', ask: 3, element })
  assert.deepEqual(boardSays({ designs: 'at', ask: 3, element: 'nope' }), { designs: 'at', ask: 3, element: null })
  // A control of the board's own, said so and no other way.
  assert.deepEqual(boardSays({ designs: 'at', ask: 3, element, control: true }), { designs: 'at', ask: 3, element, control: true })
  assert.deepEqual(boardSays({ designs: 'at', ask: 3, element, control: 'yes' }), { designs: 'at', ask: 3, element })
  // A link pressed to another board, by its file alone; Escape pressed in the board.
  assert.deepEqual(boardSays({ designs: 'go', file: 'booking.html', to: 'x' }), { designs: 'go', file: 'booking.html' })
  assert.deepEqual(boardSays({ designs: 'escape', key: 'x' }), { designs: 'escape' })
  for (const wrong of [null, 'state', {}, { designs: 'state', state: 1 }, { designs: 'size', w: Infinity, h: 1 }, { designs: 'at' }, { designs: 'open', url: 'x' }, { designs: 'go' }, { designs: 'go', file: '../booking.html' }, { designs: 'go', file: 'design.json' }, { designs: 'go', file: 'https://example.com/a.html' }])
    assert.equal(boardSays(wrong), undefined, JSON.stringify(wrong))
  assert.deepEqual(pickedElement({ label: 'p', selector: 'p', rect: { x: 'a' } }), { label: 'p', selector: 'p', rect: { x: 0, y: 0, w: 0, h: 0 } })
})

test("what a board says of an element for editing it by hand is checked too: its path numbers, its looks the ones the panel shows", () => {
  const element = { label: 'h1 · Pay', selector: 'h1', rect: { x: 1, y: 2, w: 3, h: 4 } }
  const hand = { path: [0, 2], tag: 'h1', words: true, said: 'Pay', css: 'color: red', looks: { color: 'rgb(255, 0, 0)', position: 'fixed', padding: 4 } }
  assert.deepEqual(boardSays({ designs: 'at', ask: 1, element, hand, edit: true }), { designs: 'at', ask: 1, element, hand: { ...hand, looks: { color: 'rgb(255, 0, 0)' }, layers: ['', ''] }, edit: true })
  // Its layers, one for each step of its path; a link's address.
  assert.deepEqual(handOf({ ...hand, layers: ['Header', 'Heading “Pay”'], href: '#pay' }), { ...hand, looks: { color: 'rgb(255, 0, 0)' }, layers: ['Header', 'Heading “Pay”'], href: '#pay' })
  assert.deepEqual(handOf({ ...hand, layers: ['Header'] })?.layers, ['', ''])
  assert.deepEqual(boardSays({ designs: 'at', ask: 1, element, hand: { ...hand, path: [0, '2'] }, edit: 'yes' }), { designs: 'at', ask: 1, element })
  for (const wrong of [null, {}, { ...hand, path: [] }, { ...hand, path: [-1] }, { ...hand, tag: 'h1 onload=x' }, { ...hand, said: 1 }, { ...hand, css: null }]) assert.equal(handOf(wrong), undefined, JSON.stringify(wrong))
  assert.equal(handOf({ ...hand, words: 'yes' })?.words, false)
  // Where a dragged element would go, and the words typed over in one.
  assert.deepEqual(boardSays({ designs: 'place', ask: 2, to: 1.4, line: { x: 0, y: 10, w: 100, h: 3 } }), { designs: 'place', ask: 2, to: 1, line: { x: 0, y: 10, w: 100, h: 3 } })
  assert.deepEqual(boardSays({ designs: 'place', ask: 2, to: -3, line: { x: 'a' } }), { designs: 'place', ask: 2, to: 0, line: null })
  assert.deepEqual(boardSays({ designs: 'words', path: [0, 1], text: 'New words', html: 'New words', was: 'Old' }), { designs: 'words', path: [0, 1], text: 'New words', html: 'New words', was: 'Old' })
  assert.deepEqual(boardSays({ designs: 'words', path: [0, 1], html: 'New <em>words</em>', was: 'Old <em>words</em>' }), { designs: 'words', path: [0, 1], html: 'New <em>words</em>', was: 'Old <em>words</em>' })
  // Not kept, or said by halves: nothing to write. A line too long is never cut, a cut one being no HTML.
  assert.deepEqual(boardSays({ designs: 'words', path: [0, 1], text: 5 }), { designs: 'words', path: [0, 1] })
  assert.deepEqual(boardSays({ designs: 'words', path: [0, 1], text: 'New words' }), { designs: 'words', path: [0, 1] })
  assert.deepEqual(boardSays({ designs: 'words', path: [0, 1], html: '<b>'.repeat(MAX_WORDS), was: 'Old' }), { designs: 'words', path: [0, 1] })
  assert.equal(boardSays({ designs: 'words', path: 'body', text: 'x' }), undefined)
  assert.equal(boardSays({ designs: 'place', ask: 2 }), undefined)
})

test("drawn by a real Chrome: the wheel scrolls a board right away, though its page scrolls smoothly", { skip: resolveChromePath(process.env) === undefined ? 'no Chrome on this computer' : false }, async () => {
  // A tall page that asks for smooth scrolling, as many an agent writes. Twenty quick steps of the
  // wheel, as the canvas sends them, then where the page is, read at once: each step taken in full,
  // none started smoothly and cut off by the next.
  const page = withBridge(`<!doctype html><html style="scroll-behavior:smooth"><head></head><body style="margin:0"><div style="height:5000px"></div><script>
    for (var i = 0; i < 20; i++) window.dispatchEvent(new MessageEvent('message', { data: { designs: 'scroll-by', dx: 0, dy: 50 }, source: window }));
    document.title = 'at ' + window.scrollY;
  </script></body></html>`, undefined)
  const dir = await mkdtemp(join(tmpdir(), 'designs-wheel-'))
  try {
    await writeFile(join(dir, 'board.html'), page)
    const dom = await new Promise<string>((resolve, reject) => {
      execFile(resolveChromePath(process.env)!, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--window-size=800,600', `--user-data-dir=${join(dir, 'profile')}`, '--dump-dom', pathToFileURL(join(dir, 'board.html')).href], { timeout: 30_000 }, (err, out) => (err ? reject(err) : resolve(out)))
    })
    assert.equal(/<title>(.*?)<\/title>/.exec(dom)?.[1], 'at 1000')
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
})
