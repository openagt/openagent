import { strict as assert } from 'node:assert'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveDashboardBundle } from '../dashboard/bundle.js'
import { needsChrome, smoke } from './smoke.js'

// OpenAgent started again into a new build under an open session page (#2637), in a real browser
// (smoke.ts): the page stays put, with no reload, and shows OpenAgent's card as the session pauses
// and goes on by itself; the next page it opens is the new build's.

const { demo, flow, start, runIn } = smoke()

/** Whether the page is still the document it was when marked: a reload makes a new one. */
const samePage = 'window.notReloaded === true'

test('a session page stays put through a restart into a new build, shows the card live, and loads the new build at its next page', needsChrome, async () => {
  await flow('update-under-session', async page => {
    const prompt = 'hold: move the cart to a page of its own'
    await start(page, prompt)
    await runIn(prompt, ['running'])
    await page.getByText(prompt).first().waitFor()
    const session = page.url()
    await page.evaluate('window.notReloaded = true')

    // OpenAgent stops, its runs pausing, and starts again into another build: its page is another
    // (the build is its digest, read as OpenAgent starts), put back as it was once OpenAgent is up.
    const index = join((await resolveDashboardBundle())!, 'index.html')
    const built = await readFile(index, 'utf8')
    try {
      await demo().restart(async () => {
        await page.getByText(/OpenAgent has stopped/).waitFor()
        await writeFile(index, `${built}<!-- another build -->\n`)
      })
    } finally {
      await writeFile(index, built)
    }

    // The session goes on by itself, its card saying so, on the page as it was.
    const card = page.getByTestId('restart-card')
    await card.waitFor({ timeout: 30_000 })
    await card.getByText('OpenAgent restarted').waitFor({ timeout: 30_000 })
    await runIn(prompt, ['done'])
    await page.getByText('Working', { exact: true }).waitFor({ state: 'detached', timeout: 15_000 })
    // Before, the page reloaded by itself a few seconds after OpenAgent was back.
    await page.waitForTimeout(5_000)
    assert.equal(await page.evaluate(samePage), true, 'the session page reloaded')
    assert.equal(page.url(), session)

    // Its next page is a full load, the new build's: Settings › Updates has no Reload notice.
    await page.getByRole('link', { name: 'Settings' }).or(page.getByRole('button', { name: 'Settings', exact: true })).first().click()
    await page.waitForURL(/\/settings/)
    await page.waitForLoadState('load')
    assert.equal(await page.evaluate(samePage), false, 'Settings opened in the old build')
    await page.getByRole('button', { name: 'Updates' }).click()
    await page.getByText('Updates from').waitFor()
    assert.equal(await page.getByText('OpenAgent was updated under this page').count(), 0)
  })
})
