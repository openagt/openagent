import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ADVICE_COLOR, Speedometer, UsageBar } from './react.js'

test('the bar is as long as what is left, a meter where it is named, and pale red with nothing left', () => {
  const bar = renderToStaticMarkup(<UsageBar left={59} color="var(--danger)" label="Claude" flagAt={87} />)
  assert.match(bar, /role="meter" aria-label="Claude" aria-valuenow="59".* aria-valuetext="59% left"/)
  assert.match(bar, /width:59%[^"]*background:var\(--danger\)/)
  assert.match(bar, /data-flag="87"/)
  const none = renderToStaticMarkup(<UsageBar left={0} color="var(--danger)" flagAt={87} />)
  assert.match(none, /^<div aria-hidden="true"[^>]*var\(--danger\) 20%/)
  assert.doesNotMatch(none, /data-flag|width:0/)
})

test('a line stands where what is left is to stop, also once nothing is left', () => {
  for (const left of [59, 0]) assert.match(renderToStaticMarkup(<UsageBar left={left} color="red" stopAt={20} />), /data-stop="20" style="[^"]*left:20%/)
  assert.doesNotMatch(renderToStaticMarkup(<UsageBar left={59} color="red" />), /data-stop/)
})

test('the needle is in the part of the advice, the only one that is not pale', () => {
  const of = (advice: keyof typeof ADVICE_COLOR, within: number) => {
    const drawn = renderToStaticMarkup(<Speedometer advice={advice} within={within} />)
    return { needle: Number(/data-needle="(\d+)"/.exec(drawn)![1]), strong: [...drawn.matchAll(/<path d="M7[^>]*>/g)].map(([part]) => part).filter(part => !part.includes('opacity')).map(part => /stroke="([^"]+)"/.exec(part)![1]) }
  }
  assert.deepEqual(of('use-more', 0), { needle: 4, strong: ['var(--success)'] })
  assert.deepEqual(of('use-a-bit-more', 1), { needle: 36, strong: ['var(--success)'] })
  assert.deepEqual(of('on-pace', 0.5), { needle: 50, strong: ['var(--info-calm)'] })
  assert.deepEqual(of('slow-down-a-little', 0.5), { needle: 70, strong: ['var(--warning)'] })
  assert.deepEqual(of('slow-down-a-lot', 1), { needle: 98, strong: ['var(--danger)'] })
})
