import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addBlankBoard, BLANK_BOARD, newDesign, UNTITLED } from './blank.js'
import { boardsByHand } from './byhand.js'
import { designPath } from './read.js'
import { designIn } from './write.js'

test('a design a person starts is empty, today\'s, under a name no design has; each board they choose is blank, at its size, right of the others', async () => {
  const data = await mkdtemp(join(tmpdir(), 'designs-blank-'))
  try {
    const now = new Date('2026-12-13T10:00:00Z')
    const first = await newDesign(data, 'suleimansh', now)
    assert.equal(first, '2026-12-13_untitled-design')
    assert.equal(await newDesign(data, 'suleimansh', now), '2026-12-13_untitled-design-2')
    assert.deepEqual(await designIn(data, first), { title: UNTITLED, asked: 'suleimansh', made: now.toISOString(), status: 'open', boards: [] })

    const desktop = await addBlankBoard(data, first, 'desktop')
    assert.deepEqual(desktop.board, { file: 'desktop.html', title: 'Desktop', x: 0, y: 0, w: 1280, h: 800 })
    assert.equal(await readFile(designPath(data, first, 'desktop.html'), 'utf8'), BLANK_BOARD)
    const phone = await addBlankBoard(data, first, 'phone')
    assert.deepEqual(phone.board, { file: 'phone.html', title: 'Phone', x: 1400, y: 0, w: 390, h: 844 })
    assert.equal((await addBlankBoard(data, first, 'desktop')).board.file, 'desktop-2.html')
    assert.deepEqual((await designIn(data, first))!.boards.map(board => board.file), ['desktop.html', 'phone.html', 'desktop-2.html'])
    // The agent reads the design as the person left it before it writes it again.
    assert.deepEqual(await boardsByHand(data, first), ['design.json'])
  } finally {
    await rm(data, { recursive: true, force: true })
  }
})
