import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { iconsIn, picturesFor, PICTURE_BYTES_MAX, PICTURES_MAX } from './find-picture.js'

/** A folder with the files named, each of `size` bytes (1 by default), for `body` to look in. */
async function inFolder(files: Record<string, number>, body: (dir: string) => Promise<void>) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openagent-picture-')))
  try {
    for (const [path, size] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true })
      await writeFile(join(dir, path), Buffer.alloc(size, 1))
    }
    await body(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test("the app's icons, best first: a home-screen icon, then a logo or icon, then a favicon; an SVG before a PNG, an .ico last; nearer the top, then the larger", async () => {
  await inFolder(
    {
      'favicon.ico': 10,
      'public/favicon.svg': 10,
      'public/apple-touch-icon.png': 10,
      'packages/web/public/logo.svg': 10,
      'docs/logo.png': 10,
      'logo.png': 5,
      'assets/icon.png': 50,
      'README.md': 10,
      'public/hero.png': 10,
    },
    async dir => {
      const found = (await iconsIn(dir)).map(path => path.slice(dir.length + 1))
      assert.deepEqual(found, ['public/apple-touch-icon.png', 'packages/web/public/logo.svg', 'logo.png', 'assets/icon.png', 'docs/logo.png', 'public/favicon.svg', 'favicon.ico'])
    },
  )
})

test("what is installed, built, tested or someone else's is no app's icon, nor another's mark, nor a file too big, nor one too deep", async () => {
  await inFolder(
    {
      'node_modules/lib/logo.png': 10,
      'dist/icon.png': 10,
      'test/fixtures/logo.png': 10,
      'examples/demo/logo.png': 10,
      '.cache/logo.png': 10,
      '.github/logo.png': 10,
      'docs/icon-github.svg': 10,
      'docs/logo-x.svg': 10,
      'big/logo.png': PICTURE_BYTES_MAX + 1,
      'a/b/c/d/logo.png': 10,
    },
    async dir => {
      assert.deepEqual((await iconsIn(dir)).map(path => path.slice(dir.length + 1)), ['.github/logo.png'])
    },
  )
})

test("the pictures handed to the browser: the best icons, at most 5, with their place and type, then the GitHub owner's; none for a repo elsewhere", async () => {
  await inFolder({ 'public/apple-touch-icon.png': 3, 'logo.svg': 2, 'a/logo.svg': 2, 'b/logo.svg': 2, 'c/logo.svg': 2, 'd/logo.svg': 2 }, async dir => {
    const asked: string[] = []
    const fetchOne = async (url: string) => (asked.push(url), { type: 'image/png', bytes: new Uint8Array([7, 7]) })
    const pictures = await picturesFor(dir, 'github.com/vikejs/vike', fetchOne)
    assert.equal(pictures.length, PICTURES_MAX + 1)
    assert.deepEqual(pictures.slice(0, 2), [
      { from: 'public/apple-touch-icon.png', type: 'image/png', data: Buffer.alloc(3, 1).toString('base64') },
      { from: 'logo.svg', type: 'image/svg+xml', data: Buffer.alloc(2, 1).toString('base64') },
    ])
    assert.deepEqual(pictures.at(-1), { from: 'github.com/vikejs', type: 'image/png', data: Buffer.from([7, 7]).toString('base64') })
    assert.deepEqual(asked, ['https://github.com/vikejs.png?size=192'])
    assert.deepEqual(await picturesFor(dir, 'gitlab.com/me/shop', fetchOne).then(found => found.map(one => one.from)), ['public/apple-touch-icon.png', 'logo.svg', 'a/logo.svg', 'b/logo.svg', 'c/logo.svg'])
    // GitHub not answering leaves the folder's.
    assert.equal((await picturesFor(dir, 'github.com/me/shop', async () => { throw new Error('offline') })).length, PICTURES_MAX)
  })
})
