import { describe, expect, test } from 'vitest'
import { messageWords } from './attachments.js'
import { railRows } from './session-log.js'

const IMAGE = `${'a'.repeat(64)}.png`
const FILE = `${'b'.repeat(64)}/report.pdf`

describe('a message where its images and files are not drawn', () => {
  test('is its own words, else how many of each it goes with', () => {
    expect(messageWords('Look', [IMAGE])).toBe('Look')
    expect(messageWords('', [IMAGE])).toBe('1 image')
    expect(messageWords('', [IMAGE, FILE, IMAGE])).toBe('2 images and 1 file')
    expect(messageWords('', [FILE])).toBe('1 file')
  })

  test('the jump list names one of images alone so, before the lines the chat holds and among them', () => {
    const rows = railRows([{ at: 0, turn: 1, text: '', images: [IMAGE, IMAGE] }], [{ kind: 'driver', event: { type: 'start', prompt: '', files: [FILE] } }], () => '', () => 'row')
    expect(rows).toEqual([{ id: 'turn:1', sent: '2 images', unread: 0 }, { id: 'row', sent: '1 file' }])
  })
})
