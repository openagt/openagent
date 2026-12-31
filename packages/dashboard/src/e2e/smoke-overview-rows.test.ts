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

test('what one reads on the Overview stays where it is as a card above it grows and shrinks', needsChrome, async () => {
  await flow('overview-steady', async page => {
    // Low enough for the cards to scroll.
    await page.setViewportSize({ width: 1280, height: 500 })
    await page.goto(`${demo().url}/${demo().project.id}`)
    const working = card(page, '@openagt/sessions/working')
    await working.getByText('No agent is at work.').waitFor()
    await card(page, '@openagt/sessions/accounts').waitFor()
    await page.waitForLoadState('networkidle')
    // "At work" just above the screen.
    await page.evaluate(`scrollTo(0, document.querySelector('[data-card="@openagt/sessions/working"]').getBoundingClientRect().bottom + scrollY + 10)`)
    const read = card(page, '@openagt/scheduled-agents/scheduler')
    /** How tall "At work" is, and where a card under it stands on the screen. */
    const measure = async () => ({ tall: await working.evaluate(element => element.getBoundingClientRect().height), top: await read.evaluate(element => Math.round(element.getBoundingClientRect().top)) })
    const rest = await measure()
    for (const prompt of ['hold: the first', 'hold: the second']) {
      const started = await demo().callPart<{ ok: true }>('@openagt/sessions', 'start', demo().project.id, { prompt, options: { 'git-branches': { worksIn: 'branch' } } })
      assert.ok(started.ok)
      await runIn(prompt, ['running'])
    }
    await working.getByRole('link').nth(1).waitFor({ state: 'attached' })
    const grown = await measure()
    assert.ok(grown.tall > rest.tall, 'the card above grew')
    assert.equal(grown.top, rest.top)
    const { id: agentId } = await runIn('hold: the second', ['running'])
    await demo().callPart('@openagt/sessions', 'stop', demo().project.id, { agentId })
    await working.getByRole('link').nth(1).waitFor({ state: 'detached' })
    const shrunk = await measure()
    assert.ok(shrunk.tall < grown.tall, 'the card above shrank')
    assert.equal(shrunk.top, rest.top)
  })
})

test('a card at ⅓ is a third wide, also alone in its row; Responsive fills what its row has left', needsChrome, async () => {
  await flow('overview-card-width', async page => {
    // The whole column, 56rem of cards, so a third is a third.
    await page.setViewportSize({ width: 1500, height: 900 })
    await page.goto(demo().url)
    const COMPUTER = '@openagt/computer-resources/this-computer'
    const QUEUE = '@openagt/tickets/queue'
    await page.getByRole('button', { name: 'Add cards' }).waitFor()
    await card(page, COMPUTER).hover()
    await card(page, COMPUTER).locator('[data-customize]').click()
    const widths = page.getByRole('group', { name: 'Width of Computer' })
    /** Pick a width: how wide the card then stands in its column, and whether the next card is beside it. */
    const pick = async (name: string) => {
      await widths.getByRole('button', { name, exact: true }).click()
      await widths.locator(`[aria-pressed="true"]`).and(widths.getByRole('button', { name, exact: true })).waitFor()
      const [own, next] = await boxes(page, COMPUTER, QUEUE)
      const column = await card(page, COMPUTER).evaluate(element => element.parentElement!.getBoundingClientRect().width)
      return { share: Math.round((own!.width / column) * 100), beside: own!.y === next!.y }
    }
    assert.equal(await widths.locator('[aria-pressed="true"]').textContent(), 'Full')
    // The AI Queue takes two thirds: it fits beside a third, and beside nothing wider.
    assert.deepEqual(await pick('⅓'), { share: 31, beside: true })
    assert.deepEqual(await pick('½'), { share: 48, beside: false })
    assert.deepEqual(await pick('Responsive'), { share: 31, beside: true })
    // Above a full-width card it is alone in its row.
    for (const _ of [1, 2]) await page.getByRole('button', { name: 'Move Computer: arrow keys' }).press('ArrowUp')
    await page.waitForFunction(`[...document.querySelectorAll('[data-card]')].findIndex(card => card.dataset.card === '${COMPUTER}') === 3`)
    assert.deepEqual(await pick('⅓'), { share: 31, beside: false })
    assert.deepEqual(await pick('Responsive'), { share: 100, beside: false })
  })
})

test('the bar above a card a quarter wide stays off the card beside it', needsChrome, async () => {
  await flow('overview-quarter-bar', async page => {
    await page.setViewportSize({ width: 1500, height: 900 })
    await page.goto(`${demo().url}/${demo().project.id}`)
    await page.getByRole('button', { name: 'Add cards' }).waitFor()
    await card(page, TIPS).hover()
    await card(page, TIPS).locator('[data-customize]').click()
    const quarter = page.getByRole('group', { name: 'Width of Discover' }).getByRole('button', { name: '¼' })
    await quarter.click()
    await quarter.and(page.locator('[aria-pressed="true"]')).waitFor()
    const [waiting, tips] = await boxes(page, WAITING, TIPS)
    assert.equal(waiting!.y, tips!.y, 'the two stand in one row')
    const bar = await page.getByRole('toolbar', { name: 'Discover' }).boundingBox()
    // Past the dashed frame too, 8 px around the card beside it.
    assert.ok(bar && bar.x > waiting!.x + waiting!.width + 8, `the bar starts at ${bar?.x}, the card beside it ends at ${waiting!.x + waiting!.width}`)
  })
})

test("a narrow card's name is whole until the pointer is on the card, whose heading's buttons then take their room (#3397)", needsChrome, async () => {
  await flow('overview-heading-room', async page => {
    await page.setViewportSize({ width: 1500, height: 900 })
    // The demo has no Team mode, so no members.
    const team = [{ login: 'rom', name: 'Rom', you: true, sessions: 292, cost: 59 }, { login: 'suleiman', name: 'Suleiman', sessions: 502, cost: 41 }]
    await page.route(`**/_rpc/${encodeURIComponent('@openagt/logs')}/members`, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ret: { ok: true, output: team } }) }))
    await page.goto(demo().url)
    const members = card(page, '@openagt/logs/members')
    await members.getByText('Suleiman').waitFor()
    await page.getByRole('button', { name: 'Add cards' }).waitFor()
    await members.hover()
    await members.locator('[data-customize]').click()
    await page.getByRole('group', { name: 'Width of Members' }).getByRole('button', { name: '¼', exact: true }).click()
    await members.getByRole('button', { name: 'Done' }).click()
    /** How much of the name is cut, and where the link to the team's settings stands from the card's left and whether it shows. */
    const heading = () =>
      page.evaluate<{ cut: number; link: number; shows: string }>(`(() => {
        const card = document.querySelector('[data-card="@openagt/logs/members"]')
        const name = card.querySelector('h2 > span')
        const link = card.querySelector('h2 ~ * a')
        return { cut: name.scrollWidth - name.clientWidth, link: Math.round(link.getBoundingClientRect().left - card.getBoundingClientRect().left), shows: getComputedStyle(link.parentElement).opacity }
      })()`)
    /** The heading once its buttons have faded in or out. */
    const once = async (shows: '0' | '1') => {
      for (let tries = 0; tries < 50 && (await heading()).shows !== shows; tries++) await page.waitForTimeout(50)
      return heading()
    }
    await page.mouse.move(0, 0)
    // Done leaves the keyboard on Customize, which is no part of the heading.
    const rest = await once('0')
    assert.deepEqual({ cut: rest.cut, shows: rest.shows }, { cut: 0, shows: '0' })
    await members.hover()
    const under = await once('1')
    assert.ok(under.cut > 0, 'the buttons take their room')
    assert.deepEqual({ link: under.link, shows: under.shows }, { link: rest.link, shows: '1' })
  }, { callsEach: true })
})
