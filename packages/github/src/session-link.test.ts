import { strict as assert } from 'node:assert'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeRun } from '@openagt/hooks/testing'
import { tellSessionLink } from './session-link.js'

// Everything an agent posts on GitHub links its session (#3035): what the agent is told of it.

const ROM = { login: 'brillout', name: 'Rom', id: 1005638, owner: false, owners: ['suleimansh'] }
const ID = '2026-12-21T15-51-55-648Z'
/** No secure address: the dashboard is this computer's own. */
const env = { XDG_CONFIG_HOME: join(tmpdir(), 'no-secure-address') }

/** What a run is told, all of it. */
async function told(given: Parameters<typeof fakeRun>[0]): Promise<string[]> {
  const run = fakeRun({ id: ID, env, facts: { github: { account: 'brillout-agent' } }, ...given })
  await tellSessionLink(run)
  return run.context.map(part => part.text)
}

test("an agent is told its session's link, to open what it posts with, by whom the session is for, and which commands write it", async () => {
  const [line, ...more] = await told({ project: { id: 'openagent-1a2b', name: 'openagent', dir: '/projects/openagent' }, options: { caller: ROM } })
  assert.deepEqual(more, [])
  assert.ok(line!.startsWith(`Everything you post on GitHub, on any repository, opens with a link to your session, on its first line: \`[@brillout's session](http://localhost:4200/openagent/${ID})\`.`), line)
  assert.match(line!, /`github open`.*`github comment`.*write that line for you\. Write it yourself in what you post any other way/)
})

test('a session with no project has a link too, and one nobody is known to have started says no name', async () => {
  const [line] = await told({})
  assert.ok(line!.includes(`\`[session](http://localhost:4200/session/${ID})\``), line)
})

test("a run that works as no account of OpenAgent's is told nothing: what it posts is the person's own", async () => {
  assert.deepEqual(await told({ facts: {} }), [])
})
