import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The Overview arranged by a drag, in a real browser (smoke.ts): its own drag and drop, where a card
// lands and how the page scrolls under it, none of which jsdom has.

const { demo, flow } = smoke()

const ids = (page: Page) => page.evaluate<string[]>(`[...document.querySelectorAll('[data-card]')].map(card => card.dataset.card)`)
/** How far down the page's cards are scrolled: where the first one stands. */
const firstTop = (page: Page) => page.evaluate<number>(`document.querySelector('[data-card]').getBoundingClientRect().top`)

/**
 * Pick up the card at `at` by its handle. What a card shows may come late and move the ones under it
 * between the look at the handle and the press on it: a press that picked nothing up is made again.
 */
async function pickUp(page: Page, at: number): Promise<void> {
  const handle = page.locator('[data-card]').nth(at).getByRole('button', { name: /: arrow keys$/ })
  // A card picked up is dimmed where it stood.
  const picked = () => page.evaluate<boolean>(`document.querySelectorAll('[data-card]')[${at}].classList.contains('opacity-40')`)
  for (let tries = 0; tries < 5; tries++) {
    await handle.hover()
    const box = await handle.boundingBox()
    assert.ok(box)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10, { steps: 3 })
    for (let looks = 0; looks < 10; looks++) {
      if (await picked()) return
      await page.waitForTimeout(50)
    }
    await page.mouse.up()
  }
  assert.fail('the card was not picked up')
}

test('a card of the Overview is dropped from anywhere on the page, and the page scrolls well before its edge', needsChrome, async () => {
  await flow('arrange-overview', async page => {
    // Low enough for the cards to scroll.
    await page.setViewportSize({ width: 1280, height: 500 })
    await page.goto(`${demo().url}/${demo().project.id}`)
    await page.getByRole('button', { name: 'Customize' }).click()
    // The packages' cards come a moment after the Overview's own.
    await page.locator('[data-card]').nth(3).waitFor()
    await page.waitForLoadState('networkidle')
    const before = await ids(page)

    const rest = await firstTop(page)
    await pickUp(page, before.length - 1)
    const start = await firstTop(page)
    assert.ok(start < rest, 'the last card is below the fold')
    // 70 px from the top, where the browser itself scrolls nothing yet; then the page is back at its top.
    await page.mouse.move(700, 70, { steps: 5 })
    for (let tries = 0; tries < 100 && (await firstTop(page)) < rest; tries++) await page.waitForTimeout(50)
    assert.ok((await firstTop(page)) >= rest, 'the page scrolled to its top under the drag')

    // Over the sidebar, level with the first card: on no card, and it lands before the nearest.
    const first = await page.locator('[data-card]').first().boundingBox()
    assert.ok(first)
    await page.mouse.move(20, first.y + 20, { steps: 5 })
    // A driven drag says "over" once per move, and only from its second move on one element.
    await page.mouse.move(22, first.y + 22, { steps: 2 })
    await page.locator('[data-card]').first().locator('[data-drop="before"]').waitFor()
    await page.mouse.up()
    const wanted = [before.at(-1)!, ...before.slice(0, -1)]
    for (let tries = 0; tries < 50 && (await ids(page))[0] !== wanted[0]; tries++) await page.waitForTimeout(50)
    assert.deepEqual(await ids(page), wanted)
    await page.getByRole('button', { name: 'Done' }).click()
  })
})
