import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { join } from 'node:path'
import { writeRun } from '@openagt/agent-driver'
import type { Page } from 'playwright-core'
import type { Demo } from './demo.js'
import { needsChrome, smoke } from './smoke.js'

// The sidebar's Log in a real browser (smoke.ts): it shows its last 25 runs, and the next ones as it
// is scrolled to its end. Laid out and scrolled, which jsdom does not do.

const { demo, flow } = smoke()

const RUNS = 90

/** Record that many ended runs in the demo's project, a minute apart: `Run 0` the newest. */
async function recordRuns(to: Demo): Promise<void> {
  const home = process.env.XDG_CONFIG_HOME
  // Where the demo's dashboard keeps its records: its own home's.
  process.env.XDG_CONFIG_HOME = join(to.home, '.config')
  try {
    for (let at = 0; at < RUNS; at++) {
      const startedAt = new Date(Date.UTC(2026, 6, 19, 10) - at * 60_000).toISOString()
      const card = { id: startedAt.replaceAll(/[:.]/g, '-'), startedAt, endedAt: startedAt, status: 'done', intent: `prompt ${at}`, title: `Run ${at}` }
      const written = await writeRun(to.project.cwd, card as Parameters<typeof writeRun>[1], [{ kind: 'ended', status: 'done' }])
      assert.ok(written.ok, `run ${at} is recorded`)
    }
  } finally {
    if (home === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = home
  }
}

const rows = (page: Page) => page.locator('[data-rail-part="log"] ul a')

/** Wait until the Log shows `count` runs, then make sure it stops there. */
async function shows(page: Page, count: number): Promise<void> {
  await page.waitForFunction(`document.querySelectorAll('[data-rail-part="log"] ul a').length === ${count}`)
  await page.waitForTimeout(300)
  assert.equal(await rows(page).count(), count)
}

/** Scroll the sidebar to its end, with the wheel over it, as a person does. */
async function scrollToEnd(page: Page): Promise<void> {
  await rows(page).first().hover()
  await page.mouse.wheel(0, 100_000)
}

test("the sidebar's Log shows its last 25 runs, and 25 more each time it is scrolled to its end: one project's, and every project's", needsChrome, async () => {
  await flow('log-by-pages', async page => {
    await recordRuns(demo())
    await page.reload()
    await shows(page, 25)
    for (const count of [50, 75, RUNS]) {
      await scrollToEnd(page)
      await shows(page, count)
    }
    // Every project's, which the server sends no more of than are shown, and a page.
    await page.goto(demo().url)
    await shows(page, 25)
    for (const count of [50, 75, RUNS]) {
      await scrollToEnd(page)
      await shows(page, count)
    }
    // A sidebar too tall for 25 rows is filled without a scroll.
    await page.setViewportSize({ width: 1280, height: 1800 })
    await page.reload()
    await shows(page, 50)
  })
})
