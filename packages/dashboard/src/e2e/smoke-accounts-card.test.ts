import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The agent providers' accounts laid out, in a real browser (smoke.ts): side by side where the card is
// wide, one under another where it is narrow, which jsdom, with no layout, cannot say (#3251).

const { demo, flow } = smoke()

const NAMES = { claude: ['Rom', 'Dani', 'Dani_4', 'Suleiman'], codex: ['Rom C', 'Suleiman C'] }

/** Where each account stands, by its name. */
async function places(page: Page): Promise<Record<string, { x: number; y: number }>> {
  const found: Record<string, { x: number; y: number }> = {}
  for (const name of [...NAMES.claude, ...NAMES.codex]) {
    const box = await page.getByRole('button', { name: `Details of ${name}`, exact: true }).boundingBox()
    assert.ok(box, name)
    found[name] = { x: Math.round(box.x), y: Math.round(box.y) }
  }
  return found
}

test('accounts stand side by side on a wide card, an open one with its details across it, and one under another on a narrow one', needsChrome, async () => {
  await flow('accounts-card', async page => {
    const answer = (output: unknown) => ({ contentType: 'application/json', body: JSON.stringify({ ret: { ok: true, output } }) })
    const each = (of: (name: string) => object) => ({ claude: NAMES.claude.map(of), codex: NAMES.codex.map(of) })
    const calls = `**/_rpc/${encodeURIComponent('@openagt/sessions')}`
    await page.route(`${calls}/list`, route => route.fulfill(answer(each(name => ({ name, own: false, added: '2026-12-01T10:00:00Z', of: "@rom's", mine: true, shared: true })))))
    await page.route(`${calls}/usage`, route => route.fulfill(answer(each(name => ({ name, windows: [{ window: 'seven_day', percentUsed: name.length * 3 }] })))))
    await page.goto(`${demo().url}/settings/accounts`)
    await page.getByRole('button', { name: 'Details of Rom', exact: true }).waitFor()

    const wide = await places(page)
    assert.equal(wide['Dani']!.y, wide['Rom']!.y, 'the second account stands beside the first')
    assert.ok(wide['Dani_4']!.y > wide['Rom']!.y)
    assert.equal(wide['Dani_4']!.x, wide['Rom']!.x, 'the third starts the next line')
    assert.equal(wide['Suleiman C']!.y, wide['Rom C']!.y, "the other agent's accounts follow in the same columns")

    // The left one opened: the one beside it stays, and the details take the card's width under both.
    await page.getByRole('button', { name: 'Details of Rom', exact: true }).click()
    const details = await page.locator('dl').boundingBox()
    assert.ok(details)
    const open = await places(page)
    assert.deepEqual([open['Rom'], open['Dani']], [wide['Rom'], wide['Dani']], 'no account of its line moved')
    assert.ok(details.y > open['Rom']!.y && details.y + details.height < open['Dani_4']!.y, 'the details stand under their line')
    assert.ok(details.x + details.width > open['Dani']!.x + 100, "the details reach under the second column")

    await page.setViewportSize({ width: 390, height: 844 })
    const narrow = await places(page)
    assert.equal(new Set(Object.values(narrow).map(place => place.x)).size, 1, 'one column')
  }, { callsEach: true })
})

test("on the Overview's Usage card, how an agent's accounts are used together stands beside them where the card is wide and over them where it is narrow, and the accounts' bars start on one line (#3367)", needsChrome, async () => {
  await demo().call('patchPreferences', { overviewLayouts: { '*': [{ id: '@openagt/sessions/accounts', width: '1' }] } })
  await flow('usage-card', async page => {
    const answer = (output: unknown) => ({ contentType: 'application/json', body: JSON.stringify({ ret: { ok: true, output } }) })
    const calls = `**/_rpc/${encodeURIComponent('@openagt/sessions')}`
    const week = { window: 'seven_day', percentUsed: 40, resetsAt: Date.now() + 3 * 24 * 3_600_000 }
    await page.route(`${calls}/list`, route => route.fulfill(answer({ claude: ['Rom', 'Dani'].map(name => ({ name, own: false })), codex: [{ name: 'Rom C', own: false }] })))
    // One account has two limits, whose names stand before their bars.
    await page.route(`${calls}/usage`, route => route.fulfill(answer({ claude: [{ name: 'Rom', windows: [{ window: 'five_hour', percentUsed: 10 }, week] }, { name: 'Dani', windows: [week] }], codex: [{ name: 'Rom C', windows: [week] }] })))
    await page.goto(`${demo().url}/${demo().project.id}`)
    const box = async (role: 'meter' | 'button', name: string) => {
      const found = await page.getByRole(role, { name, exact: true }).first().boundingBox()
      assert.ok(found, name)
      return found
    }
    const bars = async () => new Set(await page.locator('[data-capacity]').evaluateAll(all => all.map(bar => Math.round(bar.getBoundingClientRect().x))))
    await page.locator('[data-capacity]').nth(3).waitFor()

    const [claude, codex, dani] = [await box('meter', 'Claude'), await box('meter', 'Codex'), await box('button', 'Details of Dani')]
    assert.ok(claude.x + claude.width < dani.x, "Claude's bar stands at the left of its accounts")
    assert.ok(codex.y > dani.y, "Codex's part comes under Claude's")
    assert.equal((await bars()).size, 1, 'wide')

    await page.setViewportSize({ width: 390, height: 844 })
    const [over, first] = [await box('meter', 'Claude'), await box('button', 'Details of Rom')]
    assert.ok(over.y + over.height < first.y, "Claude's bar stands over its accounts")
    assert.equal((await bars()).size, 1, 'narrow')
  }, { callsEach: true })
})
