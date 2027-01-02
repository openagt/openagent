import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { fakePlugins } from '@openagt/plugins/testing'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { localHost } from './host.js'
import { markerCard, writeMarker } from './records.js'
import { sessionsAlive } from './session-lock.js'
import { sweep } from './sweep.js'
import { git, removeRepo, testRepo } from './test-repo.js'

// An update leaves the sessions at work (#3244): the new OpenAgent finds each by the files its
// process, of the version before, wrote and still writes. They are written out here by hand, by
// their paths and their words, never with this package's helpers: a change of either fails this test.
//
// When one must change, sessions at work through that update would be taken for dead: marked
// failed, and a message would start a second agent beside the first, in the same folder. So the
// new version also reads the files as they were, or pauses such sessions as it starts, by the pid in
// the old lock, as it did when the names in them changed (#3454, #3481, `dashboard/src/stored-names.ts`); then
// change this test.

const ID = '2026-12-28T20-00-00-000Z'
/** The session's process: this test's own, which lives. */
const PID = process.pid

test('a session at work, as the version before an update left its files, is found working, takes a message, and is not swept', async () => {
  const repo = await testRepo()
  try {
    const startedAt = '2026-12-28T20:00:00.000Z'
    const runner = { host: 'this-box', pid: PID }
    await writeMarker(repo, markerCard({ id: ID, startedAt, prompt: 'Fix the parser.', driver: 'fake', model: 'opus', mark: runner }))
    const copy = join(repo, '.branches', `agent-${ID}`)
    await git(['worktree', 'add', '-q', '-b', `agent-${ID}`, copy], repo)
    await mkdir(join(copy, '.openagent'), { recursive: true })
    await writeFile(join(copy, '.openagent', '.gitignore'), '*\n')
    await writeFile(
      join(copy, '.openagent', `${ID}.json`),
      JSON.stringify({ id: ID, startedAt, status: 'running', intent: 'Fix the parser.', driver: 'fake', model: 'opus', branch: `agent-${ID}`, caller: { runner, pid: PID, host: 'this-box', kind: 'prompt' } }),
    )
    await writeFile(join(copy, '.openagent', `${ID}.jsonl`), `${JSON.stringify({ kind: 'start', prompt: 'Fix the parser.', at: startedAt })}\n`)
    await mkdir(join(repo, '.agent-runner', 'sessions'), { recursive: true })
    await writeFile(join(repo, '.agent-runner', 'sessions', `${ID}.lock`), `${PID}\n`)

    assert.deepEqual(await sessionsAlive(repo), [ID], 'its process is known')
    const resumed: string[] = []
    const host = localHost({ plugins: fakePlugins(), host: 'this-box', spawnResume: async (_repo, session) => void resumed.push(session.id) as never })
    const project = { id: 'project', name: 'project', dir: repo }
    const listed = (await host.list(project)).map(session => ({ id: session.id, status: session.status, gone: session.gone }))
    assert.deepEqual(listed, [{ id: ID, status: 'working', gone: undefined }])

    await host.steer({ project, id: ID }, { kind: 'message', text: 'Also update the docs.' })
    const inbox = (await readFile(join(copy, '.openagent', 'inbox.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as object)
    assert.deepEqual(inbox, [{ kind: 'message', text: 'Also update the docs.' }], 'where its process reads its messages, as it reads them')
    assert.deepEqual(resumed, [], 'no second agent is started beside it')

    assert.deepEqual(await sweep(repo, { plugins: fakePlugins(), host: 'this-box', isAlive: pid => pid === PID }), { recorded: [], reclaimed: [], kept: [] })
  } finally {
    await removeRepo(repo)
  }
})
