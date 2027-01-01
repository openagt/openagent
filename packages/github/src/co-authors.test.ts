import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { humansLine, personOfSession } from './co-authors.js'

// An agent's commits name the humans who prompted them (#2941): what the agent is told of it.

const ROM = { login: 'brillout', name: 'Rom', id: 1005638, owner: false, owners: ['suleimansh'] }

test('a session that commits as an account is told to name each human who prompted a commit, with the line of whom it was started for, and how to get anyone else\'s', async () => {
  const told = await humansLine(ROM)
  assert.match(told, /^End each commit message with a `Co-authored-by:` line for each human who prompted you to make that commit, beside the line you add for yourself: /)
  assert.ok(told.includes('For @brillout, whom this session was started for: `Co-authored-by: Rom <1005638+brillout@users.noreply.github.com>`.'))
  assert.ok(told.endsWith('For anyone else, by their GitHub username: `gh api users/<login> --jq \'"Co-authored-by: \\(.name // .login) <\\(.id)+\\(.login)@users.noreply.github.com>"\'`.'))
})

test("a guest's line is asked of GitHub, as OpenAgent does not know their number there", async () => {
  assert.match(await humansLine({ login: 'passer-by', owner: false, owners: ['suleimansh'], guest: true }), /never an agent's account\. For anyone, by their GitHub username: `gh api /)
})

test('on a computer of one person, they are who git says in the project, whatever account the process commits as; on a shared one with nobody the session is for, nobody', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'co-authors-'))
  const before = { ...process.env }
  try {
    for (const args of [['init', '-q'], ['config', 'user.name', 'Dani'], ['config', 'user.email', 'dani@example.com']]) execFileSync('git', args, { cwd: dir })
    Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'dani-agent' })
    assert.deepEqual(await personOfSession(undefined, dir, async () => false), { who: 'the person at this computer', as: { name: 'Dani', email: 'dani@example.com' } })
    assert.equal(await personOfSession(undefined, dir, async () => true), undefined)
  } finally {
    for (const key of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) {
      if (before[key] === undefined) delete process.env[key]
      else process.env[key] = before[key]
    }
    rmSync(dir, { recursive: true, force: true })
  }
})
