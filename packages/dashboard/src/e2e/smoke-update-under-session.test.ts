import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import { needsChrome, smoke } from './smoke.js'

// OpenAgent started again into a new build under an open session page (#2637), in a real browser
// (smoke.ts): the page stays put, with no reload, and shows OpenAgent's card as the session pauses
// and goes on by itself; the next page it opens is the new build's, and so is the one Back opens.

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
    // Loaded at its own address, as from a link: a page the browser would keep for Back.
    await page.reload()
    await page.getByText(prompt).first().waitFor()
    await page.evaluate('window.notReloaded = true')

    // OpenAgent stops, its sessions pausing, and starts again into another build: its page is another
    // (the build is its digest, read as OpenAgent starts), put back as it was once OpenAgent is up.
    const index = join(createRequire(import.meta.url).resolve('@openagt/ui/package.json'), '..', 'dist', 'dashboard-bundle', 'index.html')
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

    // Its next page is a full load, the new build's.
    await page.getByRole('link', { name: 'Settings' }).or(page.getByRole('button', { name: 'Settings', exact: true })).first().click()
    await page.waitForURL(/\/settings/)
    await page.waitForLoadState('load')
    assert.equal(await page.evaluate(samePage), false, 'Settings opened in the old build')

    // Back to the session's page loads the new build too, never the copy of the old one the browser kept (#3466).
    const build = `document.querySelector('meta[name="openagent-build"]').content`
    const served = await page.evaluate(build)
    await page.goBack({ waitUntil: 'load' })
    assert.equal(page.url(), session)
    assert.equal(await page.evaluate(build), served, 'Back opened the old build')
  })
})
