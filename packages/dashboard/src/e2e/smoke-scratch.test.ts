import '../../../../scripts/only-by-test-node.mjs'
import { test } from 'node:test'
import { needsChrome, smoke } from './smoke.js'

// A session's scratch folder, in a real browser: the files its agent kept in its TMPDIR are in the
// session's Files pane, under its repo's, as Scratch with the disk they take, and open there. The
// session commits, so its checkout stays, and its scratch folder with it.

const { flow, start, runIn } = smoke()

test("the files a session's agent kept in its scratch folder are in its Files pane, under Scratch, and open", needsChrome, async () => {
  await flow('scratch', async page => {
    await start(page, 'commit, then check the page with scratch files')
    await page.getByText(/The page looks right: the screenshot is at /).waitFor()
    await runIn('commit, then check the page with scratch files', ['done'])
    await page.keyboard.press('Control+Shift+F')
    const scratch = page.locator('summary', { hasText: 'Scratch' })
    // Its size beside its name: a kilobyte or more, as `du` counts it.
    await scratch.getByText(/^\d+(\.\d+)? (KB|kB|B)$/).waitFor()
    await scratch.click()
    await page.locator('summary', { hasText: 'shots' }).click()
    await page.getByRole('button', { name: 'home.png' }).click()
    await page.getByRole('img', { name: 'home.png' }).waitFor()
  })
})
