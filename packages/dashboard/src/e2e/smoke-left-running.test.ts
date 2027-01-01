import '../../../../scripts/only-by-test-node.mjs'
import { test } from 'node:test'
import { needsChrome, smoke } from './smoke.js'

// What a session left running (#2608), in a real browser: a session whose agent leaves a server
// running and ends, listed in its Activity panel and on the Overview under Left running, with its
// port and its session, and stopped from there.

const { demo, flow, start, runIn } = smoke()

test("a server a session left running is on the Overview's Left running, and its Stop ends it", needsChrome, async () => {
  await flow('left-running', async page => {
    await start(page, 'leave a mock running')
    await page.getByText('The mock is served in the background: open it from Left running.').waitFor()
    await runIn('leave a mock running', ['done'])
    // The session's Activity panel lists it, with its port.
    const part = page.getByRole('region', { name: 'Left running', exact: true })
    await part.getByText(/^port \d+$/).waitFor()
    await page.goto(`${demo().url}/`)
    const card = page.getByRole('region', { name: /Left running/ })
    const row = card.getByRole('listitem').filter({ hasText: 'leave a mock running' })
    await row.getByText(/^port \d+$/).waitFor()
    await row.getByRole('link', { name: 'Open', exact: true }).waitFor()
    await row.getByRole('button', { name: /^Stop / }).click()
    await card.waitFor({ state: 'detached' })
  })
})
