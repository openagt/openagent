import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { saidCall } from '@openagt/agent-driver'
import { CLAUDE_CODE_CALLS } from './calls.js'

const said = (label: string, detail?: string) => saidCall(CLAUDE_CODE_CALLS, label, detail)

test("Claude Code's tools read as a verb and what it was done to", () => {
  assert.deepEqual(said('Bash', 'pnpm test'), { verb: 'Ran', doing: 'Running', target: 'pnpm test', detail: 'pnpm test', kind: 'command' })
  assert.deepEqual(said('Read', '/repo/AGENTS.md'), { verb: 'Read', doing: 'Reading', target: 'AGENTS.md', detail: '/repo/AGENTS.md', path: '/repo/AGENTS.md', kind: 'read' })
  assert.equal(said('Edit', '/repo/src/app.ts').verb, 'Edited')
  assert.deepEqual(said('Write', '/repo/src/new.ts'), { verb: 'Wrote', doing: 'Writing', target: 'new.ts', detail: '/repo/src/new.ts', path: '/repo/src/new.ts', kind: 'edit' })
  // What a search looked for is in the verb's grey, as Claude Code on the web says it.
  assert.deepEqual(said('Grep', 'TODO'), { verb: 'Searched', doing: 'Searching', target: 'TODO', detail: 'TODO', kind: 'search', plain: true })
  assert.deepEqual(said('Glob', '**/*.md'), { verb: 'Searched', doing: 'Searching', target: '**/*.md', detail: '**/*.md', kind: 'find', plain: true })
  assert.deepEqual(said('Skill', 'browser'), { verb: 'Ran skill', doing: 'Running skill', target: '/browser', detail: 'browser', kind: 'skill' })
  assert.equal(said('ToolSearch', 'select:Read').verb, 'Loaded tools')
  assert.deepEqual(said('TodoWrite'), { verb: 'Updated todos', doing: 'Updating todos', kind: 'other' })
  assert.equal(said('Read', '/repo/src/').target, 'src')
})

test('every tool has its word for a call still going on', () => {
  assert.deepEqual(
    ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'WebSearch', 'WebFetch', 'Skill', 'Task'].map(label => said(label).doing),
    ['Running', 'Reading', 'Editing', 'Writing', 'Searching', 'Searching the web', 'Fetching', 'Running skill', 'Starting agent'],
  )
})

test('the tools it works in the background and with other agents by are said in words', () => {
  assert.deepEqual(said('Monitor', 'errors in deploy.log'), { verb: 'Watched:', doing: 'Watching:', target: 'errors in deploy.log', detail: 'errors in deploy.log', kind: 'other' })
  assert.deepEqual(said('TaskStop'), { verb: 'Stopped a background task', doing: 'Stopping a background task', kind: 'other' })
  assert.deepEqual(said('ScheduleWakeup', 'CI takes about 8 minutes'), { verb: 'Set a wake-up:', doing: 'Setting a wake-up:', target: 'CI takes about 8 minutes', detail: 'CI takes about 8 minutes', kind: 'other' })
  assert.deepEqual(said('SendMessage', 'reviewer'), { verb: 'Messaged', doing: 'Messaging', target: 'reviewer', detail: 'reviewer', kind: 'other' })
  assert.equal(said('ListAgents').verb, 'Listed the agents')
})

test("the conversation's compaction is said in words", () => {
  assert.deepEqual(said('Compact'), { verb: 'Compacted the conversation', doing: 'Compacting the conversation', kind: 'other' })
})

test('a tool with no words of its own is said by its name, as words', () => {
  assert.equal(said('ExitPlanMode').verb, 'Exit plan mode')
  assert.equal(said('LSP').verb, 'LSP')
})

test('the calls that start a subagent have the task as their detail', () => {
  assert.equal(said('Agent', 'Map the pages').task, true)
  assert.equal(said('Task', 'Map the pages').task, true)
  assert.equal(said('Bash', 'ls').task, undefined)
})

test("an MCP server's tool reads as Claude Code on the web says a connector's: the server, then the tool", () => {
  assert.deepEqual(said('mcp__github__get_me'), { verb: 'Used github:', doing: 'Using github:', target: 'Get me', kind: 'other' })
  assert.deepEqual(said('mcp__claude_ai_Google_Drive__search_files'), { verb: 'Used Google Drive:', doing: 'Using Google Drive:', target: 'Search files', kind: 'other' })
})
