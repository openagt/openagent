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
