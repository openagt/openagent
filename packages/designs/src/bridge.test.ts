import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { boardSays, MAX_STATE, pickedElement, withBridge } from './bridge.js'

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
  for (const wrong of [null, 'state', {}, { designs: 'state', state: 1 }, { designs: 'size', w: Infinity, h: 1 }, { designs: 'at' }, { designs: 'open', url: 'x' }]) assert.equal(boardSays(wrong), undefined, JSON.stringify(wrong))
  assert.deepEqual(pickedElement({ label: 'p', selector: 'p', rect: { x: 'a' } }), { label: 'p', selector: 'p', rect: { x: 0, y: 0, w: 0, h: 0 } })
})
