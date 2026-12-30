import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The Overview arranged by a drag, in a real browser (smoke.ts): its own drag and drop, where a card
// lands and how the page scrolls under it, none of which jsdom has.

// Playwright's browser says it has a mouse: Customize, then Done, stand on the cards, under the pointer.
const { demo, flow } = smoke()

const ids = (page: Page) => page.evaluate<string[]>(`[...document.querySelectorAll('[data-card]')].map(card => card.dataset.card)`)
/** How far down the page's cards are scrolled: where the first one stands. */
const firstTop = (page: Page) => page.evaluate<number>(`document.querySelector('[data-card]').getBoundingClientRect().top`)

/** Pick up the card at `at` by its handle. */
async function pickUp(page: Page, at: number): Promise<void> {
  const handle = page.locator('[data-card]').nth(at).getByRole('button', { name: /: arrow keys$/ })
  await handle.scrollIntoViewIfNeeded()
  const box = await handle.boundingBox()
  assert.ok(box)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10, { steps: 3 })
}

test('a card of the Overview is dropped from anywhere on the page, and the page scrolls well before its edge', needsChrome, async () => {
  await flow('arrange-overview', async page => {
    // Low enough for the cards to scroll.
    await page.setViewportSize({ width: 1280, height: 500 })
    await page.goto(`${demo().url}/${demo().project.id}`)
    // The packages' cards come a moment after the Overview's own.
    await page.locator('[data-card]').nth(3).waitFor()
    await page.waitForLoadState('networkidle')
    // On the second card, which is a package's, at its heading's end: shown by the pointer on the card, and in its place a Done.
    const card = page.locator('[data-card]').nth(1)
    const press = card.locator('[data-customize]')
    const opacity = `getComputedStyle(document.querySelectorAll('[data-card]')[1].querySelector('[data-customize]')).opacity`
    assert.equal(await page.evaluate(opacity), '0')
    await card.hover()
    await page.waitForFunction(`${opacity} === '1'`)
    await press.click()
    assert.equal((await press.textContent())?.trim(), 'Done')
    assert.equal(await page.evaluate(`document.querySelectorAll('[data-card]')[1].querySelector('[data-customize]').matches(':hover')`), true, 'Done is under the pointer')
    // On every card, at the end of its heading and over none of its name.
    const over = `[...document.querySelectorAll('[data-card]')].filter(card => card.querySelector('h2')?.getBoundingClientRect().right > card.querySelector('[data-customize]').getBoundingClientRect().left).map(card => card.dataset.card)`
    assert.deepEqual(await page.evaluate(over), [])
    const before = await ids(page)
    // Until the person arranges them, the cards stand by how soon and how often one is looked at (`CARD_ORDER`).
    assert.deepEqual(
      before.map(id => id.slice(id.indexOf('/') + 1)),
      ['start', 'ui-card-waiting/waiting', 'discover/tips', 'sessions/working', 'sessions/left-running', 'tickets/queue', 'tickets/hot', 'scheduled-agents/scheduler', 'sessions/accounts', 'logs/members', 'projects/project-info'],
    )

    const rest = await firstTop(page)
    await pickUp(page, before.length - 1)
    const start = await firstTop(page)
    assert.ok(start < rest, 'the last card is below the fold')
    // 70 px from the top, where the browser itself scrolls nothing yet; then the page is back at its top.
    await page.mouse.move(700, 70, { steps: 5 })
    // A driven drag says "over" once per move, and only from its second move on one element.
    await page.mouse.move(702, 72, { steps: 2 })
    for (let tries = 0; tries < 100 && (await firstTop(page)) < rest; tries++) await page.waitForTimeout(50)
    assert.ok((await firstTop(page)) >= rest, 'the page scrolled to its top under the drag')

    // Over the sidebar, level with the first card: on no card, and it lands before the nearest.
    const first = await page.locator('[data-card]').first().boundingBox()
    assert.ok(first)
    await page.mouse.move(20, first.y + 20, { steps: 5 })
    // A second move on it, as above.
    await page.mouse.move(22, first.y + 22, { steps: 2 })
    await page.locator('[data-card]').first().locator('[data-drop="before"]').waitFor()
    await page.mouse.up()
    const wanted = [before.at(-1)!, ...before.slice(0, -1)]
    for (let tries = 0; tries < 50 && (await ids(page))[0] !== wanted[0]; tries++) await page.waitForTimeout(50)
    assert.deepEqual(await ids(page), wanted)
    await page.getByRole('button', { name: 'Done' }).first().click()
  })
})

test('Add cards previews the cards off the page and puts several back in one go; Reset to default, beside it, stays where it is on the screen and says it is saved', needsChrome, async () => {
  await flow('add-cards', async page => {
    await page.setViewportSize({ width: 1280, height: 500 })
    await page.goto(`${demo().url}/${demo().project.id}`)
    const add = page.getByRole('button', { name: 'Add cards' })
    const reset = page.getByRole('button', { name: 'Reset to default' })
    const saved = page.getByText('Saved', { exact: true })
    // There once every card is.
    await add.waitFor()
    await page.waitForLoadState('networkidle')
    // The other story of this file left a layout of its own.
    await reset.click()
    await saved.waitFor()
    await page.waitForFunction(`document.querySelector('[data-card]').dataset.card === 'start'`)
    const all = await ids(page)
    /** Where the presses under the cards stand, once the cards' own content is in. */
    const stands = async () => (await page.waitForLoadState('networkidle'), (await reset.boundingBox())!.y)

    // With every card on the page there is nothing to add, and it says so.
    await add.click()
    await page.getByRole('dialog').getByText('Every card is on the Overview.').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })

    const takeOff = async (names: string[]) => {
      const card = page.locator('[data-card]').nth(1)
      await card.hover()
      await card.locator('[data-customize]').click()
      for (const name of names) await page.getByRole('button', { name: `Take ${name} off the page` }).click()
      await page.keyboard.press('Escape')
    }
    // The prompt box takes the keyboard wherever it is drawn anew, but not from the dialog, nor from the press under the cards.
    await takeOff(['Prompt box', 'Discover', 'Coding agent accounts'])
    assert.equal((await ids(page)).length, all.length - 3)

    await reset.scrollIntoViewIfNeeded()
    const before = await stands()
    await add.click()
    const presses = page.locator('[data-overlay="dialog"] [data-add]')
    for (const left of [['Prompt box', 'Discover', 'Coding agent accounts'], ['Discover', 'Coding agent accounts'], ['Coding agent accounts']]) {
      assert.deepEqual(await presses.evaluateAll(all => all.map(one => one.getAttribute('aria-label'))), left.map(name => `Add ${name}`))
      await page.waitForFunction(`document.activeElement.ariaLabel === 'Add ${left[0]}'`)
      await presses.first().click()
      await page.waitForFunction(`document.querySelectorAll('[data-card]').length === ${all.length - left.length + 1}`)
    }
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    assert.deepEqual(await ids(page), all)
    assert.ok(Math.abs((await stands()) - before) <= 1, 'the presses keep their place as the cards come back above them')

    await takeOff(['Prompt box', 'Discover', 'Coding agent accounts'])
    await reset.scrollIntoViewIfNeeded()
    const resting = await stands()
    await reset.click()
    await saved.waitFor()
    await page.waitForFunction(`document.querySelectorAll('[data-card]').length === ${all.length}`)
    assert.deepEqual(await ids(page), all)
    assert.ok(Math.abs((await stands()) - resting) <= 1, 'Reset stays under the pointer as the page changes above it')
    await page.waitForFunction(`document.activeElement.textContent === 'Reset to default'`)
  })
})
