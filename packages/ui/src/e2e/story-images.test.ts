import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { imagesDir, type KeptImage } from '@openagt/agent-driver'
import { makeWorld, waitFor } from './harness.js'
import { onAgent } from '../dashboard-rpc/reads.js'
import { callModule } from '../dashboard-rpc/module-calls.js'

// An image dropped or pasted into the box (README.md): the page sends its bytes once, the module
// that keeps images (sessions' `composer.attachments`) keeps it on this computer under its hash, and
// a Start or a message names it. The run
// is handed the names, its record keeps them with the prompt they went with, and the image itself
// stays in the image store: never in the run's checkout, never in the project's records.

/** The smallest PNG there is: one pixel. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** The most bytes the agent takes of an image (agent-driver's `IMAGE_MAX_BYTES`). */
const IMAGE_MAX_BYTES = 3.75 * 1024 * 1024

type Kept = { ok: true; name: string } | { ok: false; error: string }

test('a screenshot goes with the start and with a message to the ended run, and the chat names it with each after a reload', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    // What the box's keep calls: sessions' server part, in no project.
    const keep = async (type: string, data: string): Promise<Kept> => {
      const called = await rpc(callModule)(null, '@openagt/sessions', 'keepImage', { type, data })
      if (!called.ok) throw new Error(called.error)
      return called.output as Kept
    }
    const kept = await keep('image/png', PNG)
    assert.ok(kept.ok, 'the image is kept')
    if (!kept.ok) return
    assert.match(kept.name, /^[0-9a-f]{64}\.png$/)
    assert.deepEqual(await readdir(imagesDir()), [kept.name])
    assert.equal((await stat(imagesDir())).mode & 0o777, 0o700, 'readable by this user alone')

    const agentId = await world.startAgent(project, 'What word is in this screenshot?', { images: [kept.name] })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'start', id: agentId, prompt: 'What word is in this screenshot?', model: 'opus', publish: 'commit', images: [kept.name] })
    await world.waitAgent(project, agentId, 'done')
    await world.waitRetired(project, agentId)
    const starts = async () => (await rpc(onAgent)(project.id, agentId)).events.flatMap(e => (e.kind === 'driver' && e.event.type === 'start' ? [[e.event.prompt, e.event.images]] : []))
    assert.deepEqual(await starts(), [['What word is in this screenshot?', [kept.name]]], 'the record names the image with its prompt')

    // Said to the ended run, the message resumes it with its own image.
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'And in this one?', images: [kept.name] }), { ok: true })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: agentId, text: 'And in this one?', images: [kept.name] })
    // One read: the diary moves from the run's checkout to its record as the run ends.
    const resumed = await waitFor(async () => {
      const said = await starts()
      return said.length === 2 ? said : undefined
    }, 'the resumed turn to reach the run\'s diary')
    assert.deepEqual(resumed[1], ['And in this one?', [kept.name]])
    await world.waitAgent(project, agentId, 'done')
    await world.waitRetired(project, agentId)

    // An image alone, with no words, continues the run, and starts one.
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: '', images: [kept.name] }), { ok: true })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: agentId, text: '', images: [kept.name] })
    assert.deepEqual((await waitFor(async () => (await starts())[2], 'the turn of the image alone to reach the run\'s diary')), ['', [kept.name]])
    await world.waitAgent(project, agentId, 'done')
    await world.waitRetired(project, agentId)
    const wordless = await world.startAgent(project, '', { images: [kept.name] })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'start', id: wordless, prompt: '', model: 'opus', publish: 'commit', images: [kept.name] })
    await world.waitAgent(project, wordless, 'done')
    await world.waitRetired(project, wordless)
    // With no image either, there is nothing to send, and nothing to start.
    const before = (await world.hostCalls()).length
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: ' ' }), { ok: true })
    await assert.rejects(world.startAgent(project, ' '), /a prompt, an image or a file is required/)
    assert.equal((await world.hostCalls()).length, before)

    // What names no image the dashboard keeps is refused, and nothing is resumed.
    const calls = (await world.hostCalls()).length
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'Look', images: ['/etc/passwd'] }), { ok: false, error: 'Images are named by the names the dashboard kept them under.' })
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'Look', images: [`${'f'.repeat(64)}.png`] }), { ok: false, error: 'An image is no longer on this computer. Take it out and add it again.' })
    await assert.rejects(world.startAgent(project, 'Look', { images: [`${'f'.repeat(64)}.png`] }), /An image is no longer on this computer/)
    assert.equal((await world.hostCalls()).length, calls)
    // Bytes that are no image of the kind they say are not kept.
    assert.deepEqual(await keep('image/jpeg', PNG), { ok: false, error: 'This is not a JPG image' })
    assert.deepEqual(await keep('image/png', 'not base64!'), { ok: false, error: 'An image is sent as its kind and its bytes in base64.' })
    // A screenshot is kept up to the size the agent takes (#2439 let none past 16 KB through), and one past it is refused in the store's words.
    const sized = (bytes: number) => Buffer.concat([Buffer.from(PNG, 'base64'), Buffer.alloc(bytes - Buffer.from(PNG, 'base64').length)]).toString('base64')
    assert.ok((await keep('image/png', sized(IMAGE_MAX_BYTES))).ok, 'an image as large as the agent takes is kept')
    assert.deepEqual(await keep('image/png', sized(IMAGE_MAX_BYTES + 1)), { ok: false, error: 'The image is larger than the agent takes' })
  } finally {
    await world.close()
  }
})

test("the images a run's agent made, read and named are kept as they were, and the chat names them, the screenshot it deleted too", async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const agentId = await world.startAgent(project, 'images')
    await world.waitAgent(project, agentId, 'done')
    await world.waitRecorded(project, agentId)
    const events = (await rpc(onAgent)(project.id, agentId)).events
    const kept = (id: string) => events.flatMap(e => (e.kind === 'driver' && e.event.type === 'output' && e.event.id === id ? (e.event.images ?? []) : []))
    const named = (images: readonly KeptImage[]) => images.map(image => [image.path, image.name.replace(/^[0-9a-f]{64}/, '<hash>')])
    // The two image files one command made, by the names it wrote them under.
    assert.deepEqual(named(kept('toolu_make')), [
      ['logo.svg', '<hash>.svg'],
      ['chart.png', '<hash>.png'],
    ])
    // What a read gave back to the agent, by the file it read.
    assert.deepEqual(named(kept('toolu_look')).map(([path, name]) => [path?.replace(/.*\//, ''), name]), [['page.png', '<hash>.png']])
    // The reply's image files, by the addresses it wrote: whole, and by its checkout's names.
    const reply = events.flatMap(e => (e.kind === 'driver' && e.event.type === 'text' ? (e.event.images ?? []) : []))
    assert.deepEqual(named(reply).map(([path, name]) => [path?.replace(/^\/.*\//, '/…/'), name]), [
      ['/…/logo.svg', '<hash>.svg'],
      ['/…/chart.png', '<hash>.png'],
      ['logo.svg', '<hash>.svg'],
    ])
    assert.equal(reply[0]!.name, kept('toolu_make')[0]!.name, 'the same image is kept once')
    // Each is in this computer's image store.
    const store = await readdir(imagesDir())
    for (const image of [...reply, ...kept('toolu_look')]) assert.ok(store.includes(image.name), image.name)
    assert.match(await readFile(join(imagesDir(), reply[0]!.name), 'utf8'), /^<svg /)
  } finally {
    await world.close()
  }
})
