import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { join } from 'node:path'
import { writeSession } from '@openagt/sessions'
import type { Page } from 'playwright-core'
import type { Demo } from './demo.js'
import { needsChrome, smoke } from './smoke.js'

// A long session, in a real browser (smoke.ts): its page opens on its last turn, at the end, reads
// the turns before as the reader scrolls up to them and keeps the reader's place as they land, and
// reads what a command printed when its row is opened. Laid out and scrolled, which jsdom does not do.

const { demo, flow } = smoke()

const SESSION = '2026-07-19T10-00-00-000Z'
const TURNS = 12
const STEPS = 40

/** A turn of the session's diary: its prompt, forty commands, each with what it printed and a word of the agent after it, and the answer. 123 lines. */
function turn(n: number): Array<{ kind: string } & Record<string, unknown>> {
  const steps = Array.from({ length: STEPS }, (_, at) => [
    { kind: 'action', label: 'Bash', detail: `echo ${n}.${at}`, whole: `echo ${n}.${at}`, id: `t${n}c${at}` },
    { kind: 'output', id: `t${n}c${at}`, text: `printed ${n}.${at}` },
    { kind: 'said', text: `step ${n}.${at} is done` },
  ]).flat()
  const answer = n === 1 ? LINKED_ANSWER : `answer ${n}`
  return [{ kind: 'start', prompt: `prompt ${n}` }, ...steps, { kind: 'said', text: answer }, { kind: 'result', text: answer }]
}

/** The first turn's answer: a bare link to a pull request and a link by its words, which the jump list's card says as `#2511` and `the guide`. */
const LINKED_ANSWER = 'answer 1: opened https://github.com/acme/shop/pull/2511, see [the guide](https://example.com/docs/guides/long-sessions/the-jump-list)'

/** Record a session of twelve such turns, ended, in the demo's project: 1,476 lines. */
async function recordLongSession(to: Demo): Promise<void> {
  const home = process.env.XDG_CONFIG_HOME
  // Where the demo's dashboard keeps its records: its own home's.
  process.env.XDG_CONFIG_HOME = join(to.home, '.config')
  try {
    const diary = [...Array.from({ length: TURNS }, (_, n) => turn(n + 1)).flat(), { kind: 'ended', status: 'done' }]
    const card = { id: SESSION, startedAt: '2026-07-19T10:00:00.000Z', endedAt: '2026-07-19T12:00:00.000Z', status: 'done', intent: 'prompt 1', title: 'A long session' }
    const written = await writeSession(to.project.cwd, card as Parameters<typeof writeSession>[1], diary)
    assert.ok(written.ok, 'the long session is recorded')
  } finally {
    if (home === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = home
  }
}

const CHAT = '[aria-label="Agent output"]'

/** The chat's scroll box, as the page has it now: where it stands, its rows, and the first row wholly in sight with its place under the chat's top edge. */
interface Chat {
  top: number
  toEnd: number
  rows: number
  /** The mark over the first row that lines are before it. */
  older: boolean
  inSight?: { id: string; at: number }
}

// Run in the page, so written as the page's own script (this package's tests are not compiled against the DOM).
const chat = (page: Page): Promise<Chat> =>
  page.evaluate(`(() => {
    const view = document.querySelector('${CHAT}')
    const edge = view.getBoundingClientRect().top
    const rows = [...view.querySelectorAll('[data-message-id]')]
    const row = rows.find(each => each.getBoundingClientRect().top - edge >= 40)
    return {
      top: view.scrollTop,
      toEnd: view.scrollHeight - view.scrollTop - view.clientHeight,
      rows: rows.length,
      older: view.querySelector('[data-testid="older-lines"]') !== null,
      ...(row ? { inSight: { id: row.dataset.messageId, at: Math.round(row.getBoundingClientRect().top - edge) } } : {}),
    }
  })()`)

/** Where the row `id` stands under the chat's top edge, in pixels. */
const placeOf = (page: Page, id: string): Promise<number | null> =>
  page.evaluate(`(() => {
    const view = document.querySelector('${CHAT}')
    const row = [...view.querySelectorAll('[data-message-id]')].find(each => each.dataset.messageId === ${JSON.stringify(id)})
    return row ? Math.round(row.getBoundingClientRect().top - view.getBoundingClientRect().top) : null
  })()`)

/** Wait until the row `id` stands under the chat's top bar, where a jump to it leaves it (as far under it as the jump's offset, 24px): on a slow computer, reading the lines back and drawing them takes seconds. */
async function underTopBar(page: Page, id: string): Promise<number> {
  const handle = await page.waitForFunction(`(() => {
    const view = document.querySelector('${CHAT}')
    const bar = Number.parseFloat(getComputedStyle(view).scrollPaddingTop) || 0
    const row = [...view.querySelectorAll('[data-message-id]')].find(each => each.dataset.messageId === ${JSON.stringify(id)})
    const top = row ? Math.round(row.getBoundingClientRect().top - view.getBoundingClientRect().top) : null
    return top !== null && top >= bar && top <= bar + 48 ? top : false
  })()`, undefined, { timeout: 15_000 })
  return (await handle.jsonValue()) as number
}

/** Wait until the chat holds more rows than `rows`. */
const moreRowsThan = (page: Page, rows: number) => page.waitForFunction(`document.querySelector('${CHAT}').querySelectorAll('[data-message-id]').length > ${rows}`)

/** Turn the wheel up over the chat, as a reader does, until it is `px` from its top or nearer. */
async function wheelUpTo(page: Page, px: number): Promise<void> {
  const box = (await page.locator(CHAT).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let turns = 0; turns < 300; turns++) {
    const { top } = await chat(page)
    if (top <= px) return
    await page.mouse.wheel(0, -Math.min(500, top - px + 50))
    await page.waitForTimeout(80)
  }
  throw new Error('the chat did not scroll up')
}

test("a long session opens on its last turn, reads the turns before on a scroll up with the reader's place kept, and a command's output when its row is opened", needsChrome, async () => {
  await recordLongSession(demo())
  await flow('long-session', async page => {
    // What the page is sent of the session before anything is opened or scrolled.
    const sent: string[] = []
    page.on('response', response => {
      if (/\/_rpc\/%40openagt%2Fsessions\/log(Before)?$/.test(response.url()) || (response.url().includes('/_session-events') && response.url().includes(SESSION))) void response.text().then(body => sent.push(body), () => {})
    })
    // Each batch of older lines is a moment on its way, so the wheel has come to rest when it lands; the first waits until
    // what stands on the page before it is read, however slow the computer.
    let landFirst = () => {}
    const firstLands = new Promise<void>(resolve => (landFirst = resolve))
    await page.route('**/_rpc/%40openagt%2Fsessions/logBefore', async route => {
      await firstLands
      await new Promise(resolve => setTimeout(resolve, 700))
      await route.continue()
    })
    // Every turn whole, as a person who keeps finished turns open reads it: folded, a turn is three rows and the last few fit a screen.
    const turnsOpen = (on: boolean) => page.request.post(`${demo().url}/_rpc/patchPreferences`, { data: [{ turnsOpen: on }] })
    assert.ok((await turnsOpen(true)).ok())
    try {
    await page.goto(`${demo().url}/${demo().project.id}/${SESSION}`)

    // Open: the last answer is there, the chat stands at its end, and the first turns are not on the page.
    await page.getByText(`answer ${TURNS}`, { exact: true }).waitFor()
    await page.waitForTimeout(500)
    const opened = await chat(page)
    assert.ok(opened.toEnd <= 2, `the chat opens at its end (${opened.toEnd}px from it)`)
    assert.ok(opened.top > 600, 'with more than a screen above')
    assert.ok(opened.older, 'and a mark that lines are before its first row')
    assert.ok(opened.rows < 200, `the last turn or so (${opened.rows} rows), not all ${TURNS} turns`)
    assert.equal(await page.getByText('prompt 1', { exact: true }).count(), 0)
    assert.equal(await page.getByText('answer 3', { exact: true }).count(), 0)

    // The turn before is read a few screens ahead of the top, as the chat opens there or on the way up, and lands above,
    // the row the reader was at staying where it was.
    const loading = page.getByRole('status', { name: 'Loading earlier messages' })
    if (!(await loading.isVisible())) await wheelUpTo(page, 300)
    await loading.waitFor()
    const before = await chat(page)
    const reading = before.inSight
    assert.ok(reading, 'a row is in sight')
    landFirst()
    await moreRowsThan(page, before.rows)
    await page.waitForTimeout(300)
    const after = await chat(page)
    assert.ok(after.top > before.top + 500, 'the lines before landed above the reader')
    const now = await placeOf(page, reading.id)
    assert.ok(now !== null && Math.abs(now - reading.at) <= 2, `the row in sight stays where it was: ${reading.at}px under the top, then ${now}px`)

    // And so on, a batch at a time, up to the first prompt, where the mark goes.
    for (let batches = 0; batches < 2 * TURNS; batches++) {
      const { older, rows } = await chat(page)
      if (!older) break
      await wheelUpTo(page, 300)
      await moreRowsThan(page, rows)
    }
    assert.equal((await chat(page)).older, false)
    await wheelUpTo(page, 0)
    await page.getByText('prompt 1', { exact: true }).waitFor()
    // What was read is on the page, for the browser's own search.
    assert.equal(await page.getByText('step 5.20 is done', { exact: true }).count(), 1)

    // No command's output was sent with any of it.
    assert.ok(sent.length > 0)
    assert.ok(!sent.join('').includes('printed '), 'what the commands printed was not sent')
    // It is read when its row is opened.
    const step = page.getByRole('button', { name: 'Bash echo 1.5', exact: true })
    await step.click()
    await page.getByLabel('Output').getByText('printed 1.5', { exact: true }).waitFor()
    } finally {
      await turnsOpen(false)
    }
  }, { callsEach: true })
})

test('a long session whose page draws its messages late, the plugins that draw them slow to come, still stands at its end once they are drawn', needsChrome, async () => {
  await flow('long-session-slow-plugins', async page => {
    // The rows come up with no words a second after the page asked, then grow by them.
    await page.route('**/_rpc/onModules', async route => {
      await new Promise(resolve => setTimeout(resolve, 2500))
      await route.continue()
    })
    await page.goto(`${demo().url}/${demo().project.id}/${SESSION}`)
    await page.getByText(`answer ${TURNS}`, { exact: true }).waitFor()
    await page.waitForTimeout(500)
    const opened = await chat(page)
    assert.ok(opened.toEnd <= 2, `the chat is at its end (${opened.toEnd}px from it)`)
  }, { callsEach: true })
})

test('the jump list of a long session names its every message from the start, and a click on one not read yet reads back to it and goes there', needsChrome, async () => {
  await flow('long-session-jump-list', async page => {
    // Every turn whole, as in the flow above: folded, the few turns that fit a screen reach back to the first.
    const turnsOpen = (on: boolean) => page.request.post(`${demo().url}/_rpc/patchPreferences`, { data: [{ turnsOpen: on }] })
    assert.ok((await turnsOpen(true)).ok())
    try {
    // Wide enough that the chat leaves room at its left, where the list stands.
    await page.setViewportSize({ width: 1600, height: 800 })
    await page.goto(`${demo().url}/${demo().project.id}/${SESSION}`)
    await page.getByText(`answer ${TURNS}`, { exact: true }).waitFor()
    await page.waitForTimeout(500)
    assert.equal(await page.getByText('prompt 1', { exact: true }).count(), 0, 'the first turn is not read yet')

    const rail = page.getByTestId('prompt-rail')
    assert.equal(await rail.locator('[data-rail-strip]').count(), TURNS, 'a dash for each message of the session')
    assert.equal(await rail.getAttribute('data-current'), String(TURNS - 1), 'the message being read is the last')
    const jump = rail.getByRole('button', { name: /^Jump to message/ })
    const at = (await jump.boundingBox())!
    // A message in the middle: the lines back to it are read, and the chat goes there at once, no glide through the session.
    const sixth = (await rail.locator('[data-rail-strip]').nth(5).boundingBox())!.y + 1
    await page.mouse.move(at.x + 4, sixth)
    const card = page.getByTestId('prompt-rail-card')
    assert.match(await card.innerText(), /6 of 12\s+prompt 6\s+The agent's answer\s+answer 6$/)
    await page.mouse.click(at.x + 4, sixth)
    // Read back to it, the chat goes to it, and it stays there as the chat settles.
    const middle = await underTopBar(page, 'turn:6')
    await page.waitForTimeout(1000)
    assert.equal(await placeOf(page, 'turn:6'), middle, 'the sixth message stays where the jump left it')
    assert.equal(await page.getByText('prompt 1', { exact: true }).count(), 0, 'the turns before it are not read')

    // The first, from there.
    await page.mouse.move(at.x + 4, at.y + 1)
    // Its answer's links by their words, a bare one by its number, not their addresses.
    assert.match(await card.innerText(), /1 of 12\s+prompt 1\s+The agent's answer\s+answer 1: opened #2511, see the guide$/)
    await page.mouse.click(at.x + 4, at.y + 1)
    const top = await underTopBar(page, 'turn:1')
    await page.waitForTimeout(1000)
    assert.equal(await placeOf(page, 'turn:1'), top, 'the first message stays where the jump left it')
    assert.equal(await rail.getAttribute('data-current'), '0', 'the message being read is the first')

    // In a chat too short for all the dashes (#2597), the wheel scrolls them under the pointer, not the chat, and the card follows.
    await page.mouse.move(at.x + 400, at.y)
    await page.setViewportSize({ width: 1600, height: 290 })
    await page.waitForTimeout(500)
    const dashes = page.getByTestId('prompt-rail-dashes')
    const past = await dashes.evaluate(box => box.scrollHeight - box.clientHeight)
    assert.ok(past > 0, 'more dashes than the rail is tall')
    const short = (await page.getByTestId('prompt-rail-box').boundingBox())!
    const foot = { x: short.x + 4, y: short.y + short.height - 2 }
    const chatAt = (await chat(page)).top
    await page.mouse.move(foot.x, foot.y)
    assert.doesNotMatch(await card.innerText(), /12 of 12/, 'the last message is past the foot')
    await page.mouse.wheel(0, 1000)
    await card.getByText('12 of 12').waitFor()
    assert.equal((await chat(page)).top, chatAt, 'the chat stands still')
    await page.mouse.click(foot.x, foot.y)
    await underTopBar(page, 'turn:12')
    // Left, the rail shows the message being read.
    await page.mouse.move(foot.x + 400, foot.y)
    await page.waitForTimeout(500)
    assert.equal(await dashes.evaluate(box => box.scrollTop), past, 'the rail stands at the last message')
    } finally {
      await turnsOpen(false)
    }
  }, { callsEach: true })
})

test("↑ in a long session's box brings back its every message from the start, also the ones whose rows are not read yet", needsChrome, async () => {
  await flow('long-session-sent-messages', async page => {
    // Every turn whole, as in the flow above: folded, the few turns that fit a screen reach back to the first.
    const turnsOpen = (on: boolean) => page.request.post(`${demo().url}/_rpc/patchPreferences`, { data: [{ turnsOpen: on }] })
    assert.ok((await turnsOpen(true)).ok())
    try {
    await page.goto(`${demo().url}/${demo().project.id}/${SESSION}`)
    await page.getByText(`answer ${TURNS}`, { exact: true }).waitFor()
    assert.equal(await page.getByText('prompt 1', { exact: true }).count(), 0, 'the first turn is not read yet')

    const box = page.getByRole('textbox', { name: 'Message', exact: true })
    const holds = () => box.innerText().then(text => text.trim())
    await box.click()
    for (let n = TURNS; n >= 1; n--) {
      await page.keyboard.press('ArrowUp')
      assert.equal(await holds(), `prompt ${n}`)
    }
    // The first is the oldest: ↑ again keeps it.
    await page.keyboard.press('ArrowUp')
    assert.equal(await holds(), 'prompt 1')
    await page.keyboard.press('ArrowDown')
    assert.equal(await holds(), 'prompt 2')
    assert.equal(await page.getByText('prompt 1', { exact: true }).count(), 0, 'and no line was read back for it')
    } finally {
      await turnsOpen(false)
    }
  }, { callsEach: true })
})
