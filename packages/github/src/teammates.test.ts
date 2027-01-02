import '../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AppContext } from '@openagt/ui/plugin'
import { readTeamPicks } from './accounts.js'
import { addingFor } from './team.js'
import { teammates } from './teammates.js'

// Someone removed from the team takes the GitHub accounts they added with them (#3467).

test('a teammate’s accounts are said with which are shared, and deleted once they are off the team, their login under way forgotten; everyone else’s stay', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'github-teammates-'))
  const before = process.env['XDG_CONFIG_HOME']
  process.env['XDG_CONFIG_HOME'] = dir
  try {
    const at = (login: string) => join(dir, 'openagent-github', login)
    for (const login of ['ana-bot', 'ana-bot-2', 'dani-bot', 'old-bot']) {
      mkdirSync(at(login), { recursive: true })
      writeFileSync(join(at(login), 'hosts.yml'), 'github.com:\n')
    }
    writeFileSync(join(dir, 'openagent-github.json'), JSON.stringify({ forSessions: { 'github.com': 'ana-bot' }, team: { owners: { 'ana-bot': 'Ana', 'ana-bot-2': 'ana', 'dani-bot': 'nitedani' }, shared: ['ana-bot', 'dani-bot'] } }))
    addingFor({ login: 'ana', owner: false, owners: ['nitedani'] })
    const app = {} as AppContext
    assert.deepEqual(await teammates.accounts('ana', app), [{ service: 'GitHub', name: '@ana-bot', shared: true }, { service: 'GitHub', name: '@ana-bot-2' }])
    await teammates.removed('ana', app)
    assert.deepEqual(['ana-bot', 'ana-bot-2', 'dani-bot', 'old-bot'].map(login => existsSync(at(login))), [false, false, true, true])
    const team = readTeamPicks()
    assert.deepEqual([team.owners, team.shared, team.adding], [{ 'dani-bot': 'nitedani' }, ['dani-bot'], undefined])
    assert.deepEqual(await teammates.accounts('ana', app), [])
  } finally {
    if (before === undefined) delete process.env['XDG_CONFIG_HOME']
    else process.env['XDG_CONFIG_HOME'] = before
    rmSync(dir, { recursive: true, force: true })
  }
})
