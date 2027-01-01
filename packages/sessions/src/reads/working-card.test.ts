import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { worktreePath } from '../folder/own-folder.js'
import { git, removeRepo, testRepo } from '../engine/test-repo.js'
import { liveDir } from '../engine/live-card.js'
import { logCardFile, logDiaryFile } from '@openagt/agent-driver'
import type { SessionCard } from '../record.js'
import { writeSession } from '../record-store.js'
import { wholeDiary, workingCard } from './session-reads.js'

// A working session as a reader that tells sessions by their branch reads it (ticket-platform#18).

test("a working session's first leg is read with its live card over its record: the marker names no branch, the live card does; a session that ended is its record", async () => {
  const repo = await testRepo()
  try {
    const id = '2026-12-06T18-30-18-952Z'
    const checkout = worktreePath(repo, id)
    await git(['worktree', 'add', '-b', `agent-${id}`, checkout], repo)
    await mkdir(liveDir(checkout), { recursive: true })
    await writeFile(join(liveDir(checkout), logCardFile(id)), JSON.stringify({ id, startedAt: '2026-12-06T18:30:19.200Z', turnStartedAt: '2026-12-06T18:30:19.200Z', status: 'running', branch: `agent-${id}`, caller: { host: 'experiment', pid: 560348, workspace: checkout } }))
    // The marker as the session wrote it as it started: running, the account it works as, no branch.
    const marker: SessionCard = { id, startedAt: '2026-12-06T18:30:19.200Z', status: 'running', caller: { host: 'experiment', gitAccount: 'suleimansh-agent' } }
    const read = await workingCard(repo, marker)
    assert.equal(read.branch, `agent-${id}`)
    assert.equal(read.turnStartedAt, '2026-12-06T18:30:19.200Z')
    assert.equal(read.caller?.['gitAccount'], 'suleimansh-agent', "what only the record knows stays")
    const ended: SessionCard = { ...marker, status: 'done', endedAt: '2026-12-06T18:35:42.000Z', branch: `agent-${id}` }
    assert.equal(await workingCard(repo, ended), ended)
    assert.deepEqual(await workingCard(repo, { ...marker, id: '2026-12-06T18-40-00-000Z' }), { ...marker, id: '2026-12-06T18-40-00-000Z' }, 'no folder: its record')
  } finally {
    await removeRepo(repo)
  }
})

test("all of a session's diary is read where it is: in its folder while it has one, else its record's; none for no such session", async () => {
  const repo = await testRepo()
  try {
    const id = '2026-12-06T18-30-18-952Z'
    const recorded = [{ kind: 'said', text: 'recorded' }]
    await writeSession(repo, { id, startedAt: '2026-12-06T18:30:19.200Z', status: 'done' }, recorded)
    assert.deepEqual(await wholeDiary(repo, id), recorded)
    const checkout = worktreePath(repo, id)
    await mkdir(liveDir(checkout), { recursive: true })
    await writeFile(join(liveDir(checkout), logDiaryFile(id)), '{"kind":"said","text":"live"}\n')
    assert.deepEqual(await wholeDiary(repo, id), [{ kind: 'said', text: 'live' }])
    assert.deepEqual(await wholeDiary(repo, '2026-12-06T18-40-00-000Z'), [])
  } finally {
    await removeRepo(repo)
  }
})
