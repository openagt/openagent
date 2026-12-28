import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readdir } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { filesDir, keepFile } from '@openagt/agent-driver'
import { makeWorld, waitFor } from './harness.js'
import { onAgent } from '../dashboard-rpc/reads.js'

// A file of any kind dropped into the box (README.md): the page sends its bytes to sessions'
// route (`composer.attachments`), which keeps it on this computer under its hash and its own name, and a
// Start or a message names it. The run is handed the names, the agent told each one's path, and its
// record keeps them with the prompt they went with; the file stays in the store, never in the checkout.

test('a PDF goes with the start and a Zip with a message to the ended run, and the record names each with its prompt', async () => {
  const world = await makeWorld()
  const rpc = world.rpc
  try {
    const project = await world.addProject()
    const spec = await keepFile('spec.pdf', Readable.from([Buffer.from('%PDF-1.7 the spec')]))
    const logs = await keepFile('logs.zip', Readable.from([Buffer.from('PK\u0003\u0004 the logs')]))
    assert.ok(spec.ok && logs.ok, 'the files are kept')
    if (!spec.ok || !logs.ok) return
    assert.deepEqual((await readdir(filesDir())).sort(), [spec.name, logs.name].map(name => name.split('/')[0]).sort())

    const agentId = await world.startAgent(project, 'Read the spec', { files: [spec.name] })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'start', id: agentId, prompt: 'Read the spec', model: 'opus', publish: 'commit', files: [spec.name] })
    await world.waitAgent(project, agentId, 'done')
    await world.waitRetired(project, agentId)
    const starts = async () => (await rpc(onAgent)(project.id, agentId)).events.flatMap(e => (e.kind === 'driver' && e.event.type === 'start' ? [[e.event.prompt, e.event.files]] : []))
    assert.deepEqual(await starts(), [['Read the spec', [spec.name]]], 'the record names the file with its prompt, apart from it')

    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'And these logs?', files: [logs.name] }), { ok: true })
    assert.deepEqual((await world.hostCalls()).at(-1), { call: 'resume', id: agentId, text: 'And these logs?', files: [logs.name] })
    const resumed = await waitFor(async () => {
      const said = await starts()
      return said.length === 2 ? said : undefined
    }, "the resumed turn to reach the run's diary")
    assert.deepEqual(resumed[1], ['And these logs?', [logs.name]])
    await world.waitAgent(project, agentId, 'done')
    await world.waitRetired(project, agentId)

    // What names no file the dashboard keeps is refused, and nothing is resumed.
    const calls = (await world.hostCalls()).length
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'Look', files: ['/etc/passwd'] }), { ok: false, error: 'Files are named by the names the dashboard kept them under.' })
    assert.deepEqual(await world.sessions(project.id, 'message', { agentId, text: 'Look', files: [`${'f'.repeat(64)}/gone.pdf`] }), { ok: false, error: 'A file is no longer on this computer. Take it out and add it again.' })
    await assert.rejects(world.startAgent(project, 'Look', { files: [`${'f'.repeat(64)}/gone.pdf`] }), /A file is no longer on this computer/)
    assert.equal((await world.hostCalls()).length, calls)
  } finally {
    await world.close()
  }
})
