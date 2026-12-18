import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The jump (⌘K / Ctrl+K) in a real browser (smoke.ts): jsdom lays nothing out, so only a browser
// scrolls its columns.

const { flow } = smoke()

/** The jump's list. */
const jump = (page: Page) => page.getByRole('dialog', { name: 'Jump to' })

/** The highlighted row's name, as the list shows it. */
const highlighted = (page: Page) => jump(page).locator('[role="option"][data-highlighted]').innerText()

/** How far the sessions' column is scrolled. */
const sessionsScroll = (page: Page) => jump(page).locator('[data-column="sessions"]').evaluate(column => column.scrollTop)

test('← and → in the jump go to the row beside the highlight and back to it, the column left unscrolled', needsChrome, async () => {
  await flow('jump-across', async page => {
    // A short window: the sessions' column scrolls with the demo's own rows.
    await page.setViewportSize({ width: 1366, height: 260 })
    await page.getByLabel('Prompt').waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Jump to' }).waitFor()
    // "e": the sessions' column first, its first row highlighted.
    await page.keyboard.type('e')
    // Once every read came: the projects' column lists blog, the sessions' its runs, the first highlighted.
    await jump(page).locator('[data-column="places"] [role="option"]', { hasText: 'blog' }).waitFor()
    await jump(page).locator('[data-column="sessions"] [role="option"][data-highlighted]', { hasText: 'Dark mode' }).waitFor()
    const start = await highlighted(page)
    const scroll = await sessionsScroll(page)
    await page.keyboard.press('ArrowLeft')
    assert.match(await highlighted(page), /^blog/, '← goes to the row beside it')
    assert.equal(await sessionsScroll(page), scroll, 'the sessions column stays where it was')
    await page.keyboard.press('ArrowRight')
    assert.equal(await highlighted(page), start, '→ goes back to the row it came from')
  })
})

test('← and → in the jump still go to the other column after a click on a column or on the details', needsChrome, async () => {
  await flow('jump-across-after-click', async page => {
    await page.setViewportSize({ width: 1366, height: 724 })
    await page.getByLabel('Prompt').waitFor()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox', { name: 'Jump to' }).waitFor()
    await page.keyboard.type('e')
    await jump(page).locator('[data-column="places"] [role="option"]', { hasText: 'blog' }).waitFor()
    await jump(page).locator('[data-column="sessions"] [role="option"][data-highlighted]', { hasText: 'Dark mode' }).waitFor()
    const start = await highlighted(page)
    // The sessions column's padding, beside its rows: on main this moved the caret to the list, which ignores ←.
    const sessions = await jump(page).locator('[data-column="sessions"]').boundingBox()
    assert.ok(sessions)
    await page.mouse.click(sessions.x + 3, sessions.y + sessions.height / 2)
    await page.keyboard.press('ArrowLeft')
    assert.match(await highlighted(page), /^blog/, '← goes to the row beside it after a click on the column')
    // The details, near their bottom: on main this moved the caret to the jump itself, which ignores every key.
    const details = await jump(page).locator('[data-details]').boundingBox()
    assert.ok(details)
    await page.mouse.click(details.x + details.width / 2, details.y + details.height - 8)
    await page.keyboard.press('ArrowRight')
    assert.equal(await highlighted(page), start, '→ goes back after a click on the details')
    assert.equal(await page.evaluate("document.activeElement?.getAttribute('role')"), 'combobox', 'the caret is still in the field')
  })
})
