import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { needsChrome, smoke } from './smoke.js'

// ↑ and ↓ in a session's box, in a real browser (smoke.ts) (#2503): the messages sent before come
// back, and in one of two lines ↑ first takes the caret up its lines, as the box's own lines are laid out.

const { flow, start, runIn } = smoke()

test("↑ and ↓ in a session's box bring back the messages sent in it, a line at a time through one of two lines", needsChrome, async () => {
  await flow('sent-messages', async page => {
    await start(page, 'add a footer')
    await page.getByText(/done: .*add a footer/).waitFor()
    await runIn('add a footer', ['done'])
    const box = page.getByRole('textbox', { name: 'Message', exact: true })
    await box.click()
    await page.keyboard.type('make it blue')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('and bold')
    await page.keyboard.press('Enter')
    await page.getByText(/^done: make it blue/).waitFor()

    const holds = () => box.innerText().then(text => text.trim())
    await box.click()
    await page.keyboard.press('ArrowUp')
    assert.equal(await holds(), 'make it blue\nand bold')
    // The caret is on its last line: ↑ takes it to the first, then to the message before.
    await page.keyboard.press('ArrowUp')
    assert.equal(await holds(), 'make it blue\nand bold')
    await page.keyboard.press('ArrowUp')
    assert.equal(await holds(), 'add a footer')
    await page.keyboard.press('ArrowDown')
    assert.equal(await holds(), 'make it blue\nand bold')
    await page.keyboard.press('ArrowDown')
    assert.equal(await holds(), '')
  })
})
