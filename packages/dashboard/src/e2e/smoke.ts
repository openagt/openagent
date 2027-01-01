// What the browser smoke stories share (smoke-*.test.ts, see README.md): the demo's real dashboard
// in a real browser, for the flows a person goes through most. The page as it is laid out and run,
// its calls to OpenAgent over HTTP, the sessions, a session's own files: what the jsdom tests (no
// layout, the calls stubbed) and the backend stories (the calls made directly) each stop short of.
// A flow that fails leaves a screenshot in test-results/. Skipped on a computer with no Chrome; the
// demo needs `pnpm build`.
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'
import { after, before } from 'node:test'
import { resolveChromePath } from '@openagt/util-chrome'
import { chromium, type Browser, type Page } from 'playwright-core'
import type { ModuleSession } from '@openagt/sessions/server'
import { startDemo, type Demo } from './demo.js'

const chrome = resolveChromePath()

/** Run in the page of a flow that stands in for one read: the page sends each call on its own (`dashboard/lib/rpc.ts`). */
const CALLS_EACH = "localStorage.setItem('openagent:calls-each', '1')"

/**
 * Run in every story's page: by the next press, and at the story's end, the keyboard is not left on
 * the page's body because the control that had it was taken away or turned disabled.
 * `window.lostFocus` names each one.
 */
const LOST_FOCUS = `(() => {
  window.lostFocus = []
  let last
  const check = () => {
    if (!last || document.activeElement !== document.body || (last.isConnected && !last.matches(':disabled'))) return
    window.lostFocus.push((last.getAttribute('aria-label') ?? last.labels?.[0]?.textContent ?? last.textContent ?? last.tagName).trim().slice(0, 60))
    last = undefined
  }
  window.checkLostFocus = check
  addEventListener('focusin', event => (last = event.target), true)
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, check, true)
})()`

/** The options of a smoke story: skipped where the computer has no Chrome. */
export const needsChrome = chrome ? {} : { skip: 'no Chrome on this computer' }

/** "When it finishes" picked in the launcher's box menu, for the next session alone, the menu shut again: Commit takes a branch of its own. */
export async function pickFinish(page: Page, level: string): Promise<void> {
  await page.getByRole('button', { name: /^Session setup/ }).click()
  await page.getByRole('radiogroup', { name: 'When it finishes' }).getByRole('radio', { name: level, exact: true }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog', { name: 'Session setup' }).waitFor({ state: 'hidden' })
}

export interface Smoke {
  /** The demo of this file's stories. */
  demo(): Demo
  /**
   * Go through one flow on a fresh page of the demo's project; a failure, or a press that left the
   * keyboard on the page's body, leaves a screenshot of the page. `callsEach`: the page sends each
   * call on its own, not the reads it asks together in one batch (`rpc-batch.ts`), for a flow that
   * stands in for one read by its address.
   */
  flow(name: string, steps: (page: Page) => Promise<void>, options?: { callsEach?: true }): Promise<void>
  /** Start a session from the launcher, as a person does. */
  start(page: Page, prompt: string): Promise<void>
  /** The project's sessions, as OpenAgent lists them. */
  sessions(): Promise<ModuleSession[]>
  /**
   * Wait until the session whose prompt this was is listed in one of `states`. The page shows a session's
   * first lines from its diary a moment before the list has the session.
   */
  runIn(prompt: string, states: ModuleSession['status'][]): Promise<ModuleSession>
}

/** A demo and a browser for the stories of the file that calls this, stood up before them and taken down after. */
export function smoke(): Smoke {
  let demo: Demo | undefined
  let browser: Browser | undefined

  before(async () => {
    if (!chrome) return
    demo = await startDemo()
    browser = await chromium.launch({ executablePath: chrome })
  })
  after(async () => {
    await browser?.close()
    await demo?.stop()
  })

  const theDemo = (): Demo => {
    if (!demo) throw new Error('no demo: the stories run only once it is up')
    return demo
  }
  const sessions = (): Promise<ModuleSession[]> => theDemo().sessionsOf(theDemo().project.id)

  return {
    demo: theDemo,
    sessions,

    async flow(name, steps, options) {
      const page = await browser!.newPage({ viewport: { width: 1280, height: 800 } })
      const thrown: string[] = []
      page.on('pageerror', err => thrown.push(err.message))
      await page.addInitScript(LOST_FOCUS)
      if (options?.callsEach) await page.addInitScript(CALLS_EACH)
      try {
        await page.goto(`${theDemo().url}/${theDemo().project.id}/new`)
        await steps(page)
        assert.deepEqual(thrown, [], 'the page threw')
        await page.waitForTimeout(300)
        assert.deepEqual(await page.evaluate('window.checkLostFocus(), window.lostFocus'), [], 'a press left the keyboard on the page')
      } catch (err) {
        await mkdir('test-results', { recursive: true })
        await page.screenshot({ path: `test-results/smoke-${name}.png`, fullPage: true }).catch(() => {})
        throw err
      } finally {
        await page.close()
      }
    },

    async start(page, prompt) {
      await page.getByLabel('Prompt').click()
      await page.keyboard.type(prompt)
      await page.getByRole('button', { name: 'Start agent' }).click()
    },

    async runIn(prompt, states) {
      const deadline = Date.now() + 30_000
      let last: ModuleSession | undefined
      for (;;) {
        last = (await sessions()).find(session => session.ask === prompt)
        if (last && states.includes(last.status)) return last
        if (Date.now() > deadline) throw new Error(`the session "${prompt}" was not ${states.join('/')} (last seen: ${last?.status ?? 'not listed'})`)
        await new Promise(r => setTimeout(r, 200))
      }
    },
  }
}
