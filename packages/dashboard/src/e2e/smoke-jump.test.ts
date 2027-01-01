import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The jump (⌘K / Ctrl+K) in a real browser (smoke.ts): jsdom lays nothing out, so only a browser
// scrolls its columns.

const { flow, start: startSession, runIn } = smoke()

/** The jump's list. */
const jump = (page: Page) => page.getByRole('dialog', { name: 'Jump to' })

/** The highlighted row's name, as the list shows it. */
const highlighted = (page: Page) => jump(page).locator('[role="option"][data-highlighted]').innerText()

/** How far the places' column is scrolled. */
const placesScroll = (page: Page) => jump(page).locator('[data-column="places"]').evaluate(column => column.scrollTop)

/**
 * A session of the demo's project, ended, for the recent results' column; then the jump, with "s" typed: shop's
 * key, so the places' column comes first, shop highlighted. Once every read came, the places' column
 * lists the repo blog too, under the pages, Settings' entries and the tickets, and the recent results' the
 * session, found by its prompt. Its first row's name.
 */
async function jumpAcross(page: Page, prompt: string): Promise<string> {
  await page.getByLabel('Prompt').waitFor()
  await startSession(page, prompt)
  await runIn(prompt, ['done'])
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('combobox', { name: 'Jump to' }).waitFor()
  await page.keyboard.type('s')
  await jump(page).locator('[data-column="places"] [role="option"]', { hasText: 'blog' }).waitFor()
  await jump(page).locator('[data-column="places"] [role="option"][data-highlighted]', { hasText: 'shop' }).waitFor()
  const session = jump(page).locator('[data-column="recent"] [role="option"]').first()
  await session.waitFor()
  return session.innerText()
}

test('← and → in the jump go to the row beside the highlight and back to it, the column left unscrolled', needsChrome, async () => {
  await flow('jump-across', async page => {
    const session = await jumpAcross(page, 'sort the shop products')
    // A short window: the places' column scrolls with the demo's own rows.
    await page.setViewportSize({ width: 1366, height: 260 })
    assert.ok(await jump(page).locator('[data-column="places"]').evaluate(column => column.scrollHeight > column.clientHeight), 'the places column scrolls')
    const start = await highlighted(page)
    const scroll = await placesScroll(page)
    await page.keyboard.press('ArrowRight')
    assert.equal(await highlighted(page), session, '→ goes to the row beside it')
    assert.equal(await placesScroll(page), scroll, 'the places column stays where it was')
    await page.keyboard.press('ArrowLeft')
    assert.equal(await highlighted(page), start, '← goes back to the row it came from')
  })
})

test('← and → in the jump still go to the other column after a click on a column or on the details', needsChrome, async () => {
  await flow('jump-across-after-click', async page => {
    await page.setViewportSize({ width: 1366, height: 724 })
    const session = await jumpAcross(page, 'sum up the sales')
    const start = await highlighted(page)
    // The places column's padding, beside its rows: on main this moved the caret to the list, which ignores →.
    const places = await jump(page).locator('[data-column="places"]').boundingBox()
    assert.ok(places)
    await page.mouse.click(places.x + 3, places.y + places.height / 2)
    await page.keyboard.press('ArrowRight')
    assert.equal(await highlighted(page), session, '→ goes to the row beside it after a click on the column')
    // The details, near their bottom: on main this moved the caret to the jump itself, which ignores every key.
    const details = await jump(page).locator('[data-details]').boundingBox()
    assert.ok(details)
    await page.mouse.click(details.x + details.width / 2, details.y + details.height - 8)
    await page.keyboard.press('ArrowLeft')
    assert.equal(await highlighted(page), start, '← goes back after a click on the details')
    assert.equal(await page.evaluate("document.activeElement?.getAttribute('role')"), 'combobox', 'the caret is still in the field')
  })
})
