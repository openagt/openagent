import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The jump list at the chat's left (#2503), in a real browser (smoke.ts): its dashes laid out, the
// card under the pointer, a click that scrolls the chat to the message, and the arrow to the next.

const { flow, start } = smoke()

// No word the scripted agent acts on (`ask`, `hold`, … in e2e/README.md): each one it answers `done: <message>`.
const TASKS = ['add a footer', 'make it blue', 'add a header', 'fix the logo', 'tidy the menu']

/** Where the row of the message `words` stands in the chat's view, from its top, in pixels. */
async function rowTop(page: Page, words: string): Promise<number> {
  return page.evaluate<number>(`(() => {
    const view = document.querySelector('[aria-label="Agent output"]')
    const row = [...view.querySelectorAll('[data-prompt]')].find(one => one.textContent.includes(${JSON.stringify(words)}))
    return row.getBoundingClientRect().top - view.getBoundingClientRect().top
  })()`)
}

test("the jump list at a session's left: a dash per message, its card under the pointer, a click and its arrows scroll the chat to the message", needsChrome, async () => {
  await flow('prompt-rail', async page => {
    // Wide enough that the chat, beside the Activity panel, leaves room at its left; short enough that it scrolls.
    await page.setViewportSize({ width: 1600, height: 560 })
    await start(page, TASKS[0]!)
    await page.getByText(`done: ${TASKS[0]}`, { exact: true }).waitFor()
    const box = page.getByRole('textbox', { name: 'Message', exact: true })
    for (const task of TASKS.slice(1)) {
      await box.click()
      await page.keyboard.type(task)
      await page.keyboard.press('Enter')
      await page.getByText(`done: ${task}`, { exact: true }).waitFor()
    }

    const rail = page.getByTestId('prompt-rail')
    assert.equal(await rail.locator('[data-rail-strip]').count(), TASKS.length)
    const jump = rail.getByRole('button', { name: /^Jump to message/ })
    const at = (await jump.boundingBox())!
    // Over the first dash: its card says the message and the agent's answer.
    await page.mouse.move(at.x + 4, at.y + 1)
    const said = await page.getByTestId('prompt-rail-card').innerText()
    assert.match(said, new RegExp(`\\ds ago, .*\\s1 of ${TASKS.length}\\s+${TASKS[0]}\\s+The agent's answer\\s+done: ${TASKS[0]}$`, 's'))
    assert.equal(await jump.getAttribute('aria-label'), `Jump to message: ${TASKS[0]}`)
    // The card is read over the chat: its surface is solid, and over the message rows beside it.
    await page.mouse.move(at.x + 4, at.y + at.height - 1)
    assert.match(await page.getByTestId('prompt-rail-card').innerText(), new RegExp(`\\s${TASKS.length} of ${TASKS.length}\\s+${TASKS.at(-1)}\n`))
    // The rail is a solid box now, its card beside it and inside the window.
    const surface = page.getByTestId('prompt-rail-surface')
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('[data-testid="prompt-rail-surface"]')).opacity`), '1', 'the rail is solid under the pointer')
    const [railBox, cardBox] = [(await surface.boundingBox())!, (await page.getByTestId('prompt-rail-card').boundingBox())!]
    assert.ok(cardBox.x >= railBox.x + railBox.width && cardBox.y >= 0 && cardBox.y + cardBox.height <= 560, `the card stands beside the rail (${JSON.stringify({ railBox, cardBox })})`)
    assert.deepEqual(await page.evaluate<{ alpha: number; onTop: boolean }>(`(() => {
      const card = document.querySelector('[data-testid="prompt-rail-card"]')
      const surface = document.querySelector('[data-testid="prompt-rail-card-surface"]')
      const colour = getComputedStyle(surface).backgroundColor
      const alpha = colour.startsWith('rgba') || colour.includes('/') ? Number(colour.match(/[\\d.]+(?=\\s*\\)$)/)[0]) : colour === 'transparent' ? 0 : 1
      // The card lets the pointer through to the rail: for the check alone, it takes the pointer, as what is drawn on top does.
      card.style.pointerEvents = 'auto'
      const box = surface.getBoundingClientRect()
      const onTop = [[box.left + box.width / 2, box.top + box.height / 2], [box.right - 8, box.top + 8], [box.right - 8, box.bottom - 8]]
        .every(([x, y]) => card.contains(document.elementFromPoint(x, y)))
      card.style.pointerEvents = ''
      return { alpha, onTop }
    })()`), { alpha: 1, onTop: true })
    await page.mouse.move(at.x + 4, at.y + 1)

    // The chat opens at its end; a click takes it to the first message, under the page's top bar.
    assert.ok((await rowTop(page, TASKS[0]!)) < 0, 'the first message is above the view')
    await page.mouse.click(at.x + 4, at.y + 1)
    await page.waitForTimeout(800)
    const chatTop = await page.evaluate<number>(`Number.parseFloat(getComputedStyle(document.querySelector('[aria-label="Agent output"]')).scrollPaddingTop) || 0`)
    const top = await rowTop(page, TASKS[0]!)
    assert.ok(top >= chatTop && top <= chatTop + 48, `the first message stands under the top bar (${top}px, the bar ${chatTop}px)`)
    await page.mouse.move(at.x + 4, at.y - 40)

    assert.equal(await rail.getAttribute('data-current'), '0', 'the message being read is the first')
    // The arrow under the rail goes to the message after the one being read.
    const next = page.getByRole('button', { name: 'Next message' })
    await next.hover()
    await next.click()
    await page.waitForTimeout(800)
    const second = await rowTop(page, TASKS[1]!)
    assert.ok(second >= chatTop && second <= chatTop + 48, `the second message stands under the top bar (${second}px)`)

    // A narrow chat (#2990), as on a laptop with the Activity panel open: the dashes stand in the little room at its left all the same, clear of its words.
    await page.mouse.move(at.x + 400, at.y)
    await page.setViewportSize({ width: 1100, height: 560 })
    await page.waitForTimeout(500)
    const narrow = await page.evaluate<{ opacity: string; room: number; box: number; dash: { left: number; right: number } }>(`(() => {
      const view = document.querySelector('[aria-label="Agent output"]')
      const edge = view.getBoundingClientRect().left
      const column = view.querySelector('[data-slot="message-scroller-content"]')
      const words = column.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(column).paddingLeft)
      const box = document.querySelector('[data-testid="prompt-rail-box"]').getBoundingClientRect()
      const dash = document.querySelector('[data-rail-strip]').getBoundingClientRect()
      return {
        opacity: getComputedStyle(document.querySelector('[data-testid="prompt-rail"]')).opacity,
        room: Math.round(words - edge),
        box: Math.round(box.right - edge),
        dash: { left: Math.round(dash.left - edge), right: Math.round(dash.right - edge) },
      }
    })()`)
    assert.ok(narrow.room > 0 && narrow.room < 48, `the chat leaves little room at its left (${JSON.stringify(narrow)})`)
    assert.equal(narrow.opacity, '1', 'the rail is shown, not only under the pointer')
    assert.ok(narrow.dash.left >= 0 && narrow.dash.right <= narrow.box && narrow.box <= narrow.room, `the dashes stand in the room, clear of the words (${JSON.stringify(narrow)})`)
  })
})
