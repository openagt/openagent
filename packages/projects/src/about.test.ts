import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describedIn, firstParagraph, READ_DESCRIPTION_MAX, readStart, shortened, type ReadStart } from './about.js'

// What a project is, read in its folder: the README's first paragraph, else its manifest's description.

/** A folder of these files, read as `describedIn` reads one. */
const folder = (files: Record<string, string>): ReadStart => async path => files[path.slice('/p/'.length)]

test("a README's first paragraph, past its title, its badges and its logo", async () => {
  const readme = [
    '<p align="center">',
    '  <img src="logo.svg" width="120">',
    '</p>',
    '',
    '# Shop',
    '',
    '[![CI](https://ci.example/badge.svg)](https://ci.example) [![npm](https://img.shields.io/npm/v/shop.svg)](https://npm.im/shop)',
    '![screenshot](shot.png)',
    '',
    'A **small** shop for [Vike](https://vike.dev) apps:',
    'carts, `checkout` and invoices.',
    '',
    'More below.',
  ].join('\n')
  assert.deepEqual(await describedIn('/p', folder({ 'README.md': readme })), { text: 'A small shop for Vike apps: carts, checkout and invoices.', from: 'README.md' })
})

test('front matter, comments, code and underlined headings are no paragraph', () => {
  assert.equal(firstParagraph('---\ntitle: x\n---\n<!-- hidden\nstill -->\nShop\n====\n\n```sh\npnpm add shop\n```\n\nThe shop.'), 'The shop.')
  assert.equal(firstParagraph('> Note: deprecated\n\n- a list\n- of things\n\n| a | b |\n\nWords at last.'), 'Words at last.')
})

test('a README of HTML and headings alone says nothing: the manifest is read', async () => {
  const files = { 'README.md': '<div align="center"><h1>Shop</h1></div>\n\n## Install\n', 'package.json': JSON.stringify({ name: 'shop', description: '  The shop.  ' }) }
  assert.deepEqual(await describedIn('/p', folder(files)), { text: 'The shop.', from: 'package.json' })
})

test("with no README, a package.json's, a pyproject.toml's or a Cargo.toml's description", async () => {
  assert.deepEqual(await describedIn('/p', folder({ 'package.json': '{"description":"A JS lib."}' })), { text: 'A JS lib.', from: 'package.json' })
  assert.deepEqual(await describedIn('/p', folder({ 'package.json': '{ broken', 'pyproject.toml': '[build-system]\ndescription = "no"\n\n[project]\nname = "x"\ndescription = "A \\"Py\\" tool." # yes\n' })), { text: 'A "Py" tool.', from: 'pyproject.toml' })
  assert.deepEqual(await describedIn('/p', folder({ 'Cargo.toml': "[package]\nname = 'x'\ndescription = 'A crate.'\n" })), { text: 'A crate.', from: 'Cargo.toml' })
})

test('a folder with none of these, or one that cannot be read, says nothing', async () => {
  assert.equal(await describedIn('/p', folder({})), undefined)
  assert.equal(await describedIn('/p', folder({ 'package.json': '{"name":"x"}' })), undefined)
  assert.equal(await describedIn('/p', async () => Promise.reject(new Error('EACCES'))), undefined)
})

test('a long paragraph is cut after a sentence, else at a word', () => {
  const sentences = `${'This is a sentence of the project. '.repeat(12)}`.trim()
  const cut = shortened(sentences)
  assert.ok(cut.length <= READ_DESCRIPTION_MAX && cut.endsWith('project.'), cut)
  const words = 'word '.repeat(100).trim()
  const cutWords = shortened(words)
  assert.ok(cutWords.length <= READ_DESCRIPTION_MAX && cutWords.endsWith('word…'), cutWords)
  assert.equal(shortened('Short.'), 'Short.')
})

test('the real folder is read: its README, and a folder by a README\'s name is none', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'projects-about-'))
  try {
    assert.equal(await describedIn(dir), undefined)
    await mkdir(join(dir, 'README.md'))
    assert.equal(await readStart(join(dir, 'README.md')), undefined)
    await writeFile(join(dir, 'README'), 'Plain words.\n')
    assert.deepEqual(await describedIn(dir), { text: 'Plain words.', from: 'README' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
