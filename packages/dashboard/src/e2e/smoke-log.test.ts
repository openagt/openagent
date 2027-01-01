import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { join } from 'node:path'
import { writeSession } from '@openagt/sessions'
import type { Page } from 'playwright-core'
import type { Demo } from './demo.js'
import { needsChrome, smoke } from './smoke.js'

// The sidebar's Log in a real browser (smoke.ts): it shows its last 25 sessions, and the next ones as it
// is scrolled to its end, and the Logs page lists the same sessions. Laid out and scrolled, which jsdom does not do.

const { demo, flow, start, runIn } = smoke()

const SESSIONS = 90

/** The session prompted again after every other one had started. */
const AGAIN = 60

/** Record that many ended sessions in the demo's project, a minute apart: `Session 0` the newest, and one of the older ones ({@link AGAIN}) prompted last. */
async function recordSessions(to: Demo): Promise<void> {
  const home = process.env.XDG_CONFIG_HOME
  // Where the demo's dashboard keeps its records: its own home's.
  process.env.XDG_CONFIG_HOME = join(to.home, '.config')
  try {
    for (let at = 0; at < SESSIONS; at++) {
      const startedAt = new Date(Date.UTC(2026, 6, 19, 10) - at * 60_000).toISOString()
      const card = { id: startedAt.replaceAll(/[:.]/g, '-'), startedAt, promptedAt: at === AGAIN ? '2026-07-19T11:00:00.000Z' : startedAt, endedAt: startedAt, status: 'done', intent: `prompt ${at}`, title: `Session ${at}` }
      const written = await writeSession(to.project.cwd, card as Parameters<typeof writeSession>[1], [{ kind: 'ended', status: 'done' }])
      assert.ok(written.ok, `session ${at} is recorded`)
    }
  } finally {
    if (home === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = home
  }
}

const rows = (page: Page) => page.locator('[data-rail-part="log"] ul a')

/** Wait until the Log shows `count` sessions, then make sure it stops there. */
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

test("the sidebar's Log shows its last 25 sessions, and 25 more each time it is scrolled to its end: one project's, and every project's", needsChrome, async () => {
  await flow('log-by-pages', async page => {
    await recordSessions(demo())
    await page.reload()
    await shows(page, 25)
    for (const count of [50, 75, SESSIONS]) {
      await scrollToEnd(page)
      await shows(page, count)
    }
    // Every project's, which the server sends no more of than are shown, and a page.
    await page.goto(demo().url)
    await shows(page, 25)
    for (const count of [50, 75, SESSIONS]) {
      await scrollToEnd(page)
      await shows(page, count)
    }
    // A sidebar too tall for 25 rows is filled without a scroll.
    await page.setViewportSize({ width: 1280, height: 1800 })
    await page.reload()
    await shows(page, 50)
  })
})

/** The addresses of the sessions a list links to, once it is scrolled until it has `count` of them; no more come after. */
async function linked(page: Page, list: string, count: number): Promise<string[]> {
  const sessions = () => page.evaluate<string[]>(`[...new Set([...document.querySelectorAll('${list} a[href]')].map(link => link.getAttribute('href')).filter(href => /T\\d\\d-\\d\\d-\\d\\d-\\d{3}Z(\\?all)?$/.test(href)))].sort()`)
  for (let tries = 0; tries < 300 && (await sessions()).length < count; tries++) {
    await page.evaluate(`document.querySelector('${list} [data-log-end]')?.scrollIntoView()`)
    await page.waitForTimeout(100)
  }
  await page.waitForTimeout(300)
  return sessions()
}

test('the Logs page lists the sessions of the sidebar\'s Log, one project\'s and every project\'s; one that asks a question stays in its place in both, marked, and the Overview lists it', needsChrome, async () => {
  await flow('one-list', async page => {
    const prompt = 'ask which colour the login page should be'
    await start(page, prompt)
    await runIn(prompt, ['waiting'])
    for (const [address, all] of [[`${demo().url}/${demo().project.id}/logs`, false], [`${demo().url}/logs`, true]] as const) {
      await page.goto(address)
      const inLog = await linked(page, '[data-rail-part="log"]', SESSIONS + 1)
      assert.equal(inLog.length, SESSIONS + 1, 'the Log has every session')
      assert.deepEqual(await linked(page, 'main', SESSIONS + 1), inLog, all ? "every project's" : "the project's")
      // The session just started, then the old one prompted again, then the newest of the others.
      for (const list of ['[data-rail-part="log"]', 'main']) {
        const names = await page.evaluate<string[]>(`[...document.querySelectorAll('${list} a[href]')].map(link => link.getAttribute('aria-label') ?? link.textContent)`)
        assert.deepEqual(names.flatMap(name => /^(ask which|Session \d+)/.exec(name)?.[0] ?? []).slice(0, 3), ['ask which', `Session ${AGAIN}`, 'Session 0'], list)
      }
      assert.equal(await page.locator('[data-slot="sidebar"]').getByText('Waiting on human').count(), 0)
      for (const list of ['[data-rail-part="log"]', 'main']) assert.equal(await page.locator(`${list} [aria-label="Needs answer"], ${list} :text-is("Needs answer")`).count() > 0, true, `${list} marks what waits`)
    }
    await page.goto(demo().url)
    await page.getByRole('region', { name: 'Waiting on human' }).getByRole('link', { name: /^Needs answer/ }).first().waitFor()
  })
})
