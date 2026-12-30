import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Route } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The launcher's box with Session setup open, in a real browser (smoke.ts): where a press puts the
// keyboard is the browser's layout and focus rules, which jsdom does not play out.

const { flow, demo } = smoke()

test('a click on the prompt box shuts Session setup and leaves the box taking what is typed', needsChrome, async () => {
  await flow('session-setup-to-prompt', async page => {
    // The Overview's box: on the New session page the menu stands over the box.
    await page.goto(demo().url)
    // Tall enough that the menu, its controls in, opens under the box: on a lower page it opens over it.
    await page.setViewportSize({ width: 1280, height: 1200 })
    const setup = page.getByRole('dialog', { name: 'Session setup' })
    const prompt = page.getByLabel('Prompt')
    await page.getByRole('button', { name: /^Session setup/ }).click()
    await setup.waitFor()
    // In the box, under its one line of text: where a person aims at a box that is taller than its text.
    const line = (await prompt.boundingBox())!
    await page.mouse.click(line.x + line.width / 2, line.y + line.height + 4)
    await setup.waitFor({ state: 'hidden' })
    await page.keyboard.type('add a footer')
    assert.equal(await prompt.innerText(), 'add a footer')
    // Past the menu's closing motion, after which a focus handed back would land.
    await page.waitForTimeout(500)
    await page.keyboard.type(' with the year')
    assert.equal(await prompt.innerText(), 'add a footer with the year')
  })
})

test('Session setup opened by a click leaves the caret in the box, where it was: what is typed goes on into it, a press in the menu keeps it there, and it is there once the menu shuts (#2983)', needsChrome, async () => {
  await flow('session-setup-keeps-the-caret', async page => {
    const setup = page.getByRole('dialog', { name: 'Session setup' })
    const prompt = page.getByLabel('Prompt')
    const button = page.getByRole('button', { name: /^Session setup/ })
    const caretInBox = () => page.waitForFunction(`document.activeElement?.closest('[contenteditable]') != null`)
    const opened = async () => {
      await button.click()
      await setup.waitFor()
      // Past the menu's opening motion, after which a focus moved into it would have landed.
      await page.waitForTimeout(300)
      await caretInBox()
    }
    // Once the page has settled: the box takes the caret as it opens, and the button says the model it read.
    await caretInBox()
    await button.filter({ hasText: 'Opus 5.5 Medium' }).waitFor()
    await page.keyboard.type('fix the header')
    for (const _ of 'header') await page.keyboard.press('ArrowLeft')

    // Open: what is typed goes into the box, before "header", where the caret was.
    await opened()
    await page.keyboard.type('page ')
    assert.equal(await prompt.innerText(), 'fix the page header')
    // A press in the menu picks, and leaves the menu open and the caret in the box.
    await setup.getByRole('radiogroup', { name: 'Effort' }).getByRole('radio', { name: 'High', exact: true }).click()
    await button.filter({ hasText: 'Opus 5.5 High' }).waitFor()
    await caretInBox()
    assert.ok(await setup.isVisible(), 'the menu is still open')
    // Escape shuts it, and the caret stays.
    await page.keyboard.press('Escape')
    await setup.waitFor({ state: 'hidden' })
    await caretInBox()
    await page.keyboard.type('top ')
    assert.equal(await prompt.innerText(), 'fix the page top header')

    // Its search takes the caret to be typed in; a click on the page away from the menu and the box, on nothing that
    // takes the focus (its empty foot), shuts it and gives the caret back.
    await opened()
    await setup.getByLabel('Search projects and repos').click()
    await page.waitForFunction(`document.activeElement?.getAttribute('aria-label') === 'Search projects and repos'`)
    const { width, height } = page.viewportSize()!
    await page.mouse.click(width - 100, height - 100)
    await setup.waitFor({ state: 'hidden' })
    await caretInBox()

    // Its own button.
    await opened()
    await button.click()
    await setup.waitFor({ state: 'hidden' })
    await caretInBox()

    // A pick: the launcher moves to the agent's pick, with what is typed, and the box has the caret.
    await opened()
    await page.getByRole('option', { name: /^Any projects/ }).click()
    await button.filter({ hasText: 'Any projects' }).waitFor()
    await caretInBox()
    await page.keyboard.type('X')
    assert.match(await prompt.innerText(), /X/)

    // A repo picked shuts the menu and opens its Add project dialog over the page, which keeps the keyboard while it adds
    // (held here: added, the launcher opens the new project, its box taking the caret); closed, it gives the caret back.
    const held: Route[] = []
    await page.route(url => url.pathname === '/_rpc/%40openagt%2Fprojects/addProject', route => void held.push(route))
    await opened()
    await page.getByRole('option', { name: /^blog/ }).click()
    const adding = page.getByRole('dialog', { name: 'Add project' })
    await adding.waitFor()
    await page.waitForTimeout(500)
    assert.ok(await page.evaluate(`!!document.activeElement?.closest('[role="dialog"][aria-label="Add project"]')`), 'the dialog has the keyboard')
    await page.keyboard.press('Escape')
    await adding.waitFor({ state: 'detached' })
    await caretInBox()
    await Promise.all(held.map(route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'held by the story' }) })))
  })
})

test('on the New session page, Session setup is wider than the box was, the box as wide with it, whole, and with its button in the middle of the screen; shut, the box goes back (#3369)', needsChrome, async () => {
  await flow('session-setup-in-the-middle', async page => {
    const setup = page.getByRole('dialog', { name: 'Session setup' })
    const button = page.getByRole('button', { name: /^Session setup/ })
    const box = page.locator('[data-slot="message-box"]')
    await button.filter({ hasText: 'Opus 5.5 Medium' }).waitFor()
    for (const [width, height] of [[1440, 900], [1280, 1200], [1000, 600]] as const) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(500)
      const rest = (await button.boundingBox())!
      const narrow = (await box.boundingBox())!
      await button.click()
      await setup.waitFor()
      // Past the glide.
      await page.waitForTimeout(700)
      const [menu, under, wide] = [(await setup.boundingBox())!, (await button.boundingBox())!, (await box.boundingBox())!]
      const at = `at ${width}x${height}: ${JSON.stringify({ menu, under, wide })}`
      assert.ok(Math.abs(under.y - (menu.y + menu.height) - 6) <= 1.5, `the menu stands on its button, ${at}`)
      assert.ok(Math.abs(menu.y - (height - under.y - under.height)) <= 2, `as much room over the menu as under the button, ${at}`)
      assert.ok(menu.y >= 15, `the menu is whole on the screen, ${at}`)
      if (width >= 1280) {
        assert.ok(menu.width > narrow.width, `wider than the box was, ${at}`)
        // The box's tray goes 8 past the box on each side.
        assert.ok(Math.abs(wide.x - 8 - menu.x) <= 1 && Math.abs(wide.width + 16 - menu.width) <= 1, `the box's tray is as wide as the menu, ${at}`)
      }
      await page.keyboard.press('Escape')
      await setup.waitFor({ state: 'hidden' })
      await page.waitForTimeout(500)
      assert.ok(Math.abs((await button.boundingBox())!.y - rest.y) <= 1, `the box is back, ${at}`)
      assert.ok(Math.abs((await box.boundingBox())!.width - narrow.width) <= 1, `as wide as it was, ${at}`)
    }
  })
})
