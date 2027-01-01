import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync, crc32 } from 'node:zlib'
import { test } from 'node:test'
import { worktreePath } from '@openagt/sessions/folder'
import { needsChrome, smoke, pickFinish } from './smoke.js'

// A changed image in the Changes pane, laid out in a real browser (smoke.ts): its Before and its
// After are each drawn at a size that shows them, the press around each no wider than the picture.

const { demo, flow, start, runIn } = smoke()

/** An SVG as many are written: a viewBox and no width or height, so it has no size of its own. */
const svg = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">\n  <path fill="${fill}" d="M7 1h18a6 6 0 0 1 6 6v18a6 6 0 0 1-6 6H7a6 6 0 0 1-6-6V7a6 6 0 0 1 6-6z"/>\n</svg>\n`

/** A PNG of one colour, `width` by `height`. */
function png(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])))
    return Buffer.concat([head, Buffer.from(type), data, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())])
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))])
}

function put(dir: string, side: 'before' | 'after'): void {
  mkdirSync(join(dir, 'public'), { recursive: true })
  writeFileSync(join(dir, 'public/favicon.svg'), svg(side === 'before' ? '#4f46e5' : '#16a34a'))
  writeFileSync(join(dir, 'public/banner.png'), png(120, 60, side === 'before' ? [79, 70, 229] : [22, 163, 74]))
}

test('a changed SVG with no size of its own and a changed PNG each show their Before and After, drawn', needsChrome, async () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd })
  put(demo().project.cwd, 'before')
  git(demo().project.cwd, 'add', '-A')
  git(demo().project.cwd, 'commit', '-qm', 'favicon and banner')
  await flow('changed-images', async page => {
    // On a branch of its own, Commit picked: what this looks at is its checkout.
    await pickFinish(page, 'Commit')
    await start(page, 'commit the new colours')
    const session = await runIn('commit the new colours', ['done'])
    put(worktreePath(demo().project.cwd, session.id), 'after')
    await page.reload()
    await page.locator('[aria-label="shop: its changes"] >> visible=true').first().click()
    for (const file of ['favicon.svg', 'banner.png']) {
      await page.locator(`figure img[alt^="${file}"]`).nth(1).waitFor({ state: 'attached' })
      await page.waitForFunction(`[...document.querySelectorAll('figure img[alt^="${file}"]')].every(img => img.complete)`)
      const sides = (await page.evaluate(`[...document.querySelectorAll('figure')]
        .map(figure => ({ figure, img: figure.querySelector('img') }))
        .filter(({ img }) => img && img.alt.startsWith(${JSON.stringify(file)}))
        .map(({ figure, img }) => {
          const drawn = img.getBoundingClientRect()
          return { word: figure.querySelector('figcaption').textContent, width: Math.round(drawn.width), height: Math.round(drawn.height), press: Math.round(img.closest('button').getBoundingClientRect().width) }
        })`)) as Array<{ word: string; width: number; height: number; press: number }>
      assert.deepEqual(
        sides.map(side => side.word),
        ['Before', 'After'],
        `${file} shows both sides`,
      )
      for (const side of sides) {
        // The SVG as large as the pane lets it be, square as its viewBox; the PNG at its own size, or smaller in its shape.
        if (file.endsWith('.svg')) assert.ok(side.width >= 32 && side.width === side.height, `${file}, ${side.word}: drawn ${side.width}x${side.height}`)
        else assert.ok(side.width > 0 && side.width <= 120 && Math.abs(side.width - 2 * side.height) <= 1, `${file}, ${side.word}: drawn ${side.width}x${side.height}`)
        assert.equal(side.press, side.width, `${file}, ${side.word}: the press is as wide as the picture`)
      }
    }
  })
})
