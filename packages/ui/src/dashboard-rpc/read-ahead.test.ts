import '../../../../scripts/only-by-test-node.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { callerNow, readCallersWith, type TeamCaller } from '@openagt/team'
import { forgetKept } from '../dashboard/kept-reads.js'
import { listTestProject } from '../test-projects.js'
import { currentCaller } from '../team/caller.js'
import { readAhead } from './read-ahead.js'
import { onProjects } from './projects.js'
import { testDashboardContext } from './test-context.js'

// What a page asks first is asked as the dashboard comes up, for each person who may open one: the
// first page after a start finds it read.

const OWNER: TeamCaller = { login: 'nitedani', owner: true, first: true, owners: ['nitedani'] }
const MATE: TeamCaller = { login: 'suleimansh', owner: false, owners: ['nitedani'] }

test("a page's first reads are asked ahead for each person in turn, as their page asks them; a read that fails stops nothing", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openagent-read-ahead-'))
  const previous = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = join(dir, 'config')
  readCallersWith(currentCaller)
  try {
    const repo = join(dir, 'shop')
    execFileSync('git', ['init', '-q', '-b', 'main', repo])
    await listTestProject(repo)
    // What a project's row says of it is one of those reads: who it was asked for, each time.
    const askedFor: (string | undefined)[] = []
    let fails = false
    const ctx = testDashboardContext({
      projectState: async () => {
        askedFor.push(callerNow()?.login)
        if (fails) throw new Error('unreadable')
        return { errors: [], notes: [] }
      },
    })
    forgetKept()
    await readAhead(ctx, [OWNER, MATE])
    assert.deepEqual(askedFor, ['nitedani', 'suleimansh'])
    // On a computer no team shares, as nobody.
    await readAhead(ctx, [undefined])
    assert.deepEqual(askedFor, ['nitedani', 'suleimansh', undefined])
    assert.equal((await onProjects(ctx)).length, 1)
    fails = true
    await readAhead(ctx, [undefined])
    assert.equal(askedFor.length, 5)
  } finally {
    readCallersWith(() => undefined)
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME
    else process.env.XDG_CONFIG_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
