import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Locator, Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// A session's menu on its row in the sidebar, in a real browser (smoke.ts): its ⋯ shows in place of
// the row's age, by the pointer and by the keyboard, and a right-click opens the same menu; none of
// which jsdom lays out.

const { flow, start, runIn } = smoke()

const NAME = 'sort the shop products'

/** The session's row, in the sidebar's list `part`. */
const rowIn = (page: Page, part: 'pinned' | 'log') => page.locator(`[data-rail-part="${part}"] li`, { has: page.locator('[data-row-menu]') }).first()
const dots = (row: Locator) => row.locator('[data-row-menu]')
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true })
// Read in the page as a string: these tests compile without the DOM's types.
const opacity = (page: Page, part: 'pinned' | 'log') => page.evaluate<string>(`getComputedStyle(document.querySelector('[data-rail-part="${part}"] [data-row-menu]')).opacity`)

/** Wait until the ⋯ of the first row of `part` is drawn at `value`, its fade over. */
async function drawnAt(page: Page, part: 'pinned' | 'log', value: string, what: string): Promise<void> {
  for (let tries = 0; tries < 50 && (await opacity(page, part)) !== value; tries++) await page.waitForTimeout(50)
  assert.equal(await opacity(page, part), value, what)
}

test("a session is pinned from the ⋯ of its row, stays pinned over a reload, and is unpinned by a right-click", needsChrome, async () => {
  await flow('row-menu', async page => {
    await page.getByLabel('Prompt').waitFor()
    await start(page, NAME)
    await runIn(NAME, ['done'])
    const logged = rowIn(page, 'log')
    await logged.waitFor()
    await page.mouse.move(900, 300)
    await drawnAt(page, 'log', '0', 'at rest the row shows its age')
    await logged.locator('a').hover()
    await drawnAt(page, 'log', '1', 'under the pointer it shows the ⋯')
    const at = page.url()
    await dots(logged).click()
    // It opens to the left of the ⋯, over the sidebar and not the page: their right edges on one line, once it has come in.
    const menu = page.getByRole('menu')
    await menu.waitFor()
    await page.waitForTimeout(400)
    const [menuBox, dotsBox] = [await menu.boundingBox(), await dots(logged).boundingBox()]
    assert.ok(menuBox && dotsBox)
    assert.ok(Math.abs(menuBox.x + menuBox.width - (dotsBox.x + dotsBox.width)) <= 1, `the menu ends at ${menuBox.x + menuBox.width}, the ⋯ at ${dotsBox.x + dotsBox.width}`)
    // Wider than the room left of the ⋯ (a longer menu, a narrower sidebar), it moves right only as far as it must, still ending by the ⋯.
    await page.keyboard.press('Escape')
    await page.addStyleTag({ content: '[role=menu] { min-width: 300px !important }' })
    await dots(logged).click()
    await menu.waitFor()
    await page.waitForTimeout(400)
    const [wide, dotsNow] = [await menu.boundingBox(), await dots(logged).boundingBox()]
    assert.ok(wide && dotsNow)
    assert.ok(wide.x < dotsNow.x && wide.x + wide.width - (dotsNow.x + dotsNow.width) < 40, `the wide menu stands from ${wide.x} to ${wide.x + wide.width}, the ⋯ from ${dotsNow.x}`)
    await item(page, 'Pin').click()
    const pinned = rowIn(page, 'pinned')
    await pinned.waitFor()
    assert.equal(page.url(), at, 'the press did not go anywhere')
    await page.reload()
    await pinned.waitFor()
    // The keyboard: the ⋯ is the stop after its row, and has the keyboard again once the menu is shut.
    await pinned.locator('a').focus()
    await page.keyboard.press('Tab')
    await drawnAt(page, 'pinned', '1', 'the keyboard on it, the ⋯ is shown')
    await page.keyboard.press('Enter')
    await item(page, 'Unpin').waitFor()
    await page.keyboard.press('Escape')
    await item(page, 'Unpin').waitFor({ state: 'detached' })
    assert.ok(await page.evaluate<boolean>(`document.activeElement?.matches('[data-rail-part="pinned"] [data-row-menu]') === true`), 'the ⋯ has the keyboard back')
    await pinned.locator('a').click({ button: 'right' })
    await item(page, 'Unpin').click()
    await rowIn(page, 'log').waitFor()
    await pinned.waitFor({ state: 'detached' })
  })
})

test("a session is renamed while it works, from its row and from its page, and keeps that name once it has ended; the row's menu leaves the keyboard to the dialog it opened (#3444)", needsChrome, async () => {
  await flow('rename', async page => {
    const prompt = 'hold the shop shelves'
    await page.getByLabel('Prompt').waitFor()
    await start(page, prompt)
    await runIn(prompt, ['running'])
    const row = (name: string) => page.locator('[data-rail-part="log"]').getByRole('link', { name: new RegExp(`^${name}`) })
    const bar = (name: string) => page.locator('main').getByRole('button', { name: `${name}, session actions` })
    const menuGone = () => page.getByRole('menu').waitFor({ state: 'detached' })
    // The field has the keyboard, its name selected: what is typed takes its place.
    const rename = async (name: string): Promise<void> => {
      await item(page, 'Rename…').click()
      const field = page.getByRole('dialog', { name: 'Rename session' }).getByLabel('Name')
      await field.waitFor()
      await menuGone()
      await page.waitForTimeout(100)
      await page.keyboard.type(name)
      assert.equal(await field.inputValue(), name)
      await page.keyboard.press('Enter')
      await field.waitFor({ state: 'detached' })
    }
    await row(prompt).click({ button: 'right' })
    await rename('Shelf order')
    await row('Shelf order').waitFor()
    await bar('Shelf order').click()
    await rename('Shelves by price')
    await row('Shelves by price').waitFor()
    await bar('Shelves by price').waitFor()
    // Its process ends it, and writes the name it had over the record.
    await page.getByRole('button', { name: 'Stop agent' }).click()
    await runIn(prompt, ['stopped'])
    await page.reload()
    await bar('Shelves by price').waitFor()
    await row('Shelves by price').click({ button: 'right' })
    await item(page, 'Delete session…').click()
    await page.getByRole('alertdialog').waitFor()
    await menuGone()
    await page.waitForTimeout(100)
    assert.equal(await page.evaluate<string | undefined>('document.activeElement?.textContent'), 'Cancel', 'the question has the keyboard')
    await page.keyboard.press('Enter')
    await page.getByRole('alertdialog').waitFor({ state: 'detached' })
  })
})
