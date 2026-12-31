import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Page } from 'playwright-core'
import { needsChrome, smoke } from './smoke.js'

// The report-bug plugin in a real browser (smoke.ts): a picture of the page is the page's own elements
// drawn into a canvas, which jsdom cannot do, so only a browser says what the picture holds.

const { demo, flow } = smoke()

const panel = (page: Page) => page.getByRole('dialog', { name: 'Report a bug' })
const editor = (page: Page) => page.getByRole('alertdialog', { name: 'Draw on the picture' })

async function capture(page: Page, way: 'Page' | 'Area'): Promise<void> {
  await panel(page).getByRole('button', { name: 'Capture' }).click()
  await page.getByRole('menuitem', { name: new RegExp(`^${way}`) }).click()
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The plugin starts off: switched on for the person, as in Settings › Plugins, and the page loaded
 * again with its press on the rail.
 */
async function withReportBug(page: Page): Promise<void> {
  assert.deepEqual(await demo().call('sendSwitchPlugin', 'report-bug', true), { ok: true })
  await page.reload()
  await page.getByLabel('Prompt').waitFor()
}

// Run in the page, on the thumbnail of the one picture attached: the picture's size, the colour of each of
// `points` in it as `[r, g, b]`, and, given what the browser itself showed (a PNG of the window), the
// share of each of `rects` that is not the same. A pixel differs by more than two drawings of one
// letter's edge do.
const PICTURE = `async ({ points, shown, rects }) => {
  const drawn = async src => {
    const picture = await createImageBitmap(await (await fetch(src)).blob())
    const ctx = new OffscreenCanvas(picture.width, picture.height).getContext('2d')
    ctx.drawImage(picture, 0, 0)
    return { picture, ctx }
  }
  const { picture, ctx } = await drawn(document.querySelector('[aria-label="Attached"] img').src)
  const browsers = shown === undefined ? undefined : (await drawn('data:image/png;base64,' + shown)).ctx
  return {
    width: picture.width,
    height: picture.height,
    colours: points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)]),
    differs: rects.map(({ x, y, width, height }) => {
      const [ours, theirs] = [ctx, browsers].map(each => each.getImageData(x, y, width, height).data)
      let differing = 0
      for (let i = 0; i < ours.length; i += 4) if ([0, 1, 2].some(channel => Math.abs(ours[i + channel] - theirs[i + channel]) > 64)) differing++
      return differing / (width * height)
    }),
  }
}`

function pictureOf(page: Page, { points = [], shown, rects = [] }: { points?: [number, number][]; shown?: Buffer; rects?: Rect[] }): Promise<{ width: number; height: number; colours: number[][]; differs: number[] }> {
  return page.evaluate(`(${PICTURE})(${JSON.stringify({ points, shown: shown?.toString('base64'), rects })})`)
}

const whole = (rect: Rect): Rect => ({ x: Math.ceil(rect.x), y: Math.ceil(rect.y), width: Math.floor(rect.width) - 1, height: Math.floor(rect.height) - 1 })

test('a picture of the page is the page as the browser shows it, without the report’s own panel, and is attached from the editor', needsChrome, async () => {
  await flow('report-bug-page', async page => {
    await withReportBug(page)
    // What the browser shows before the panel is over it. The pointer is where the press is, as it is at the capture.
    await page.getByRole('button', { name: 'Report a bug' }).hover()
    const shown = await page.screenshot()
    await page.getByRole('button', { name: 'Report a bug' }).click()
    await panel(page).getByRole('textbox', { name: 'Title' }).fill('The sidebar is cut off')
    const over = whole((await panel(page).boundingBox())!)
    await capture(page, 'Page')
    await editor(page).getByText('1280 × 800').waitFor({ timeout: 30_000 })
    await editor(page).getByRole('button', { name: 'Attach to the report' }).click()
    const thumbnail = panel(page).getByRole('list', { name: 'Attached' }).locator('img')
    await thumbnail.waitFor()
    const { width, height, differs } = await pictureOf(page, { shown, rects: [{ x: 0, y: 0, width: 1280, height: 800 }, over] })
    assert.deepEqual([width, height], [1280, 800], "the window's size")
    // Measured: 0.3% of the window (a letter's edge here and there), and nothing under the panel, where a picture with the panel in it differs by 7%.
    const [ofWindow, underPanel] = differs as [number, number]
    assert.ok(ofWindow < 0.01, `the picture is what the browser showed: ${(ofWindow * 100).toFixed(2)}% of it differs`)
    assert.ok(underPanel < 0.01, `the page is under where the panel stood, not the panel: ${(underPanel * 100).toFixed(2)}% differs`)
    assert.equal(await panel(page).getByRole('textbox', { name: 'Title' }).inputValue(), 'The sidebar is cut off', 'the draft is as it was')
  })
})

test('on a phone, the report opened from the column stands over it, and is written and closed there', needsChrome, async () => {
  await flow('report-bug-phone', async page => {
    await withReportBug(page)
    await page.setViewportSize({ width: 390, height: 800 })
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('button', { name: 'Report a bug' }).click()
    const title = panel(page).getByRole('textbox', { name: 'Title' })
    await title.click({ timeout: 5_000 })
    await title.fill('The sidebar is cut off')
    await panel(page).getByRole('button', { name: 'Close' }).click({ timeout: 5_000 })
    await panel(page).waitFor({ state: 'detached' })
  })
})

test('an area dragged out is taken alone, and what is drawn on it in the editor is in the picture attached', needsChrome, async () => {
  await flow('report-bug-area', async page => {
    await withReportBug(page)
    await page.getByRole('button', { name: 'Report a bug' }).click()
    await capture(page, 'Area')
    await page.getByRole('dialog', { name: 'Capture an area' }).waitFor()
    assert.equal(await panel(page).count(), 0, 'the panel steps out of the way')
    await page.mouse.move(400, 200)
    await page.mouse.down()
    await page.mouse.move(600, 300, { steps: 4 })
    await page.mouse.move(800, 440, { steps: 4 })
    await page.mouse.up()
    await page.getByText('400 × 240').waitFor()
    await page.keyboard.press('Enter')
    await editor(page).getByText('400 × 240').waitFor({ timeout: 30_000 })
    // A red box from (40, 40) to (200, 120) of the picture, and a black one over (300, 160) to (380, 220).
    const canvas = (await editor(page).getByLabel('The picture').boundingBox())!
    const drag = async (from: [number, number], to: [number, number]) => {
      await page.mouse.move(canvas.x + from[0], canvas.y + from[1])
      await page.mouse.down()
      await page.mouse.move(canvas.x + to[0], canvas.y + to[1], { steps: 4 })
      await page.mouse.up()
    }
    await drag([40, 40], [200, 120])
    await editor(page).getByRole('button', { name: /^Hide/ }).click()
    await drag([300, 160], [380, 220])
    await editor(page).getByRole('button', { name: 'Attach to the report' }).click()
    const thumbnail = panel(page).getByRole('list', { name: 'Attached' }).locator('img')
    await thumbnail.waitFor()
    const { width, height, colours } = await pictureOf(page, { points: [[120, 40], [340, 190]] })
    assert.deepEqual([width, height], [400, 240], "the area's size")
    const [edge, hidden] = colours as [number[], number[]]
    assert.ok(edge[0]! > 180 && edge[1]! < 120 && edge[2]! < 120, `the box's edge is red: ${edge}`)
    assert.deepEqual(hidden, [0, 0, 0], 'what was hidden is black')
    assert.match(await panel(page).getByRole('list', { name: 'Attached' }).innerText(), /Area/)
  })
})
