import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The Overview's cards side by side, in a real browser (smoke.ts): how tall a card stands beside another, and what a
// card shows in the room it has, which jsdom, with no layout, cannot say (#3326).

const { demo, flow, start, runIn } = smoke()

const card = (page: Page, id: string) => page.locator(`[data-card="${id}"]`)
const WAITING = '@openagt/ui-card-waiting/waiting'
const TIPS = '@openagt/discover/tips'

/** Where the cards `ids` stand, once each is drawn whole. */
async function boxes(page: Page, ...ids: string[]) {
  return Promise.all(
    ids.map(async id => {
      const box = await card(page, id).boundingBox()
      assert.ok(box, id)
      return box
    }),
  )
}

test('an empty card is one line, also beside a taller one', needsChrome, async () => {
  await flow('overview-empty-card', async page => {
    await page.goto(`${demo().url}/${demo().project.id}`)
    await card(page, WAITING).getByText("AI doesn't need you.").waitFor()
    await card(page, TIPS).getByText('Team mode').waitFor()
    const [waiting, tips] = await boxes(page, WAITING, TIPS)
    assert.equal(waiting!.y, tips!.y, 'the two stand in one row')
    // Its heading, and one line of a card.
    assert.ok(waiting!.height < 90, `the empty card is ${waiting!.height} high`)
    assert.ok(tips!.height > 150)
  })
})

test('"Waiting on human" says which session waits, also beside another card in a narrow window', needsChrome, async () => {
  await flow('overview-waiting-names', async page => {
    await start(page, 'ask which colour the login page should be')
    await runIn('ask which colour the login page should be', ['waiting'])
    await page.setViewportSize({ width: 1100, height: 900 })
    await page.goto(`${demo().url}/${demo().project.id}`)
    const row = card(page, WAITING).getByRole('link').first()
    await row.waitFor()
    await card(page, TIPS).getByText('Team mode').waitFor()
    const [waiting, tips] = await boxes(page, WAITING, TIPS)
    assert.equal(waiting!.y, tips!.y, 'the two stand in one row')
    const name = row.locator('.text-foreground').first()
    assert.notEqual(await name.textContent(), '')
    const cut = await name.evaluate(element => element.scrollWidth - element.clientWidth)
    assert.equal(cut, 0, "the session's name is whole")
    const [box, line] = await Promise.all([row.boundingBox(), name.boundingBox()])
    assert.ok(box && line && line.width > 50 && line.x + line.width <= box.x + box.width, 'and inside its row')
  })
})
