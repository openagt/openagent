import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { SessionEvent } from '@openagt/sessions'
import { needsChrome, smoke } from './smoke.js'

// A file that is no image, picked with the message box's +, in a real browser (smoke.ts): the page
// sends its bytes to sessions' route as it goes into the box, which shows it as a tile by its
// name and size; the Start names it, the session goes with it, and the chat's tile downloads it as it was.

const { demo, flow, start, runIn } = smoke()

const SPEC = '%PDF-1.7 the spec of the checkout page'

test('a PDF picked with the + is a tile in the box, goes with the Start, and its tile in the chat downloads it', needsChrome, async () => {
  await flow('files', async page => {
    await page.getByRole('button', { name: 'Commands' }).click()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: 'Add files or photos' }).click()])
    await chooser.setFiles({ name: 'spec.pdf', mimeType: 'application/pdf', buffer: Buffer.from(SPEC) })
    const box = page.locator('[data-slot="message-box"]')
    // Kept, it is a link to its copy on this computer.
    await box.getByRole('link', { name: 'Download spec.pdf' }).waitFor()
    assert.ok(await box.getByText(`${SPEC.length} B`).isVisible(), 'its size is said')
    await start(page, 'read the spec')
    const session = await runIn('read the spec', ['done'])
    const log = await demo().callPart<{ events: SessionEvent[] }>('@openagt/sessions', 'log', demo().project.id, { sessionId: session.id })
    assert.ok('events' in log)
    const files = log.events.flatMap(e => (e.kind === 'driver' && e.event.type === 'start' ? (e.event.files ?? []) : []))
    assert.equal(files.length, 1)
    assert.match(files[0]!, /^[0-9a-f]{64}\/spec\.pdf$/)
    const tile = page.getByRole('link', { name: 'Download spec.pdf' })
    await tile.waitFor()
    const href = await tile.getAttribute('href')
    assert.equal(href, `/_files/${files[0]!.split('/')[0]}/spec.pdf`)
    assert.equal(await page.evaluate(async (at: string) => (await fetch(at)).text(), href!), SPEC)
  })
})
