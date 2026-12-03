import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { needsChrome, smoke } from './smoke.js'

// The launcher's box with Session setup open, in a real browser (smoke.ts): where a press puts the
// keyboard is the browser's layout and focus rules, which jsdom does not play out.

const { flow } = smoke()

test('a click on the prompt box shuts Session setup and leaves the box taking what is typed', needsChrome, async () => {
  await flow('session-setup-to-prompt', async page => {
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
