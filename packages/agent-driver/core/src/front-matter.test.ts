import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { frontMatterValue } from './front-matter.js'

/** What `lines`, a file's front matter, say of `key`. */
const said = (lines: string, key = 'description') => frontMatterValue(`---\n${lines}\n---\n\n# Deploy\n\ndescription: not here\n`, key)

test('the words of a key are read as they are written: plain, quoted, on several lines or as a block, less a comment', () => {
  assert.equal(said('name: deploy\ndescription: Deploy the shop.\npaths: x'), 'Deploy the shop.')
  assert.equal(said('description: Use when asked: "deploy it", or #3 fails # later'), 'Use when asked: "deploy it", or')
  assert.equal(said('description: "Say \\"go\\": it deploys."  # quoted'), 'Say "go": it deploys.')
  assert.equal(said("description: 'The shop''s own'"), "The shop's own")
  assert.equal(said('description: "Deploy\n\n  the shop."'), 'Deploy\nthe shop.')
  assert.equal(said('description: Deploy\n  the shop\n\n  now.\nname: deploy'), 'Deploy the shop\nnow.')
  assert.equal(said('description:\n  Deploy the shop.'), 'Deploy the shop.')
  assert.equal(said('description: >-\n  Deploy\n  the shop.\n\n  Then rest.\nname: deploy'), 'Deploy the shop.\nThen rest.')
  assert.equal(said('description: |\n  Deploy:\n    - the shop\nname: deploy'), 'Deploy:\n  - the shop')
  assert.equal(frontMatterValue('---\r\ndescription: Deploy.\r\n---\r\n', 'description'), 'Deploy.')
})

test('a list is read item by item, on one line or one a line, indented or not', () => {
  assert.deepEqual(said('paths: ["src/{a,b}.ts", \'*.sql\', db/**]', 'paths'), ['src/{a,b}.ts', '*.sql', 'db/**'])
  assert.deepEqual(said('paths:\n  - "db/**"\n  - src/**/*.ts\nname: x', 'paths'), ['db/**', 'src/**/*.ts'])
  assert.deepEqual(said('paths:\n- src/{a,b}.ts\n- "*.sql" # all of them\nname: x', 'paths'), ['src/{a,b}.ts', '*.sql'])
  assert.deepEqual(said('paths: []', 'paths'), [])
})

test('a key that is not there, one with nothing or something other than words, and a file with no front matter say nothing', () => {
  assert.equal(said('name: deploy'), undefined)
  assert.equal(said('description:\nname: deploy'), undefined)
  assert.equal(said('description: {a: b}'), undefined)
  assert.equal(said('description: "never closed'), undefined)
  assert.equal(said('metadata:\n  description: of something else'), undefined)
  assert.equal(frontMatterValue('# Deploy\n\ndescription: Deploy.\n', 'description'), undefined)
})
