import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { IMAGE_FILE_MAX_BYTES, imageDataUrl, imageFileType } from './image-file.js'

test('an image file is known by its extension, whatever its case; any other file is none', () => {
  assert.equal(imageFileType('docs/shot.PNG'), 'image/png')
  assert.equal(imageFileType('logo.svg'), 'image/svg+xml')
  assert.equal(imageFileType('a.jpeg'), 'image/jpeg')
  assert.equal(imageFileType('src/app.ts'), undefined)
  assert.equal(imageFileType('png'), undefined)
  assert.equal(imageFileType('assets.png/README'), undefined)
})

test('an image is sent as a data address, one too large or no image not at all', () => {
  assert.equal(imageDataUrl('a.png', Buffer.from('hi')), 'data:image/png;base64,aGk=')
  assert.equal(imageDataUrl('a.txt', Buffer.from('hi')), undefined)
  assert.equal(imageDataUrl('a.png', Buffer.alloc(IMAGE_FILE_MAX_BYTES + 1)), undefined)
})
