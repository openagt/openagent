import '../../../../scripts/only-by-test-node.mjs'
import { strict as assert } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serverInstructions } from './claude-code-instructions.js'

test("what Claude Code's agent read of its MCP servers' instructions is in the file it keeps the conversation in: what came, less what went, by server", () => {
  const dir = mkdtempSync(join(tmpdir(), 'claude-instructions-'))
  try {
    const folder = join(dir, 'projects', '-home-me-shop')
    mkdirSync(folder, { recursive: true })
    mkdirSync(join(dir, 'projects', '-another'))
    const delta = (added: Record<string, string>, removedNames: string[] = []) => JSON.stringify({ type: 'attachment', attachment: { type: 'mcp_instructions_delta', addedNames: Object.keys(added), addedBlocks: Object.entries(added).map(([name, text]) => `## ${name}\n${text}`), removedNames } })
    writeFileSync(
      join(folder, 's1.jsonl'),
      [
        JSON.stringify({ type: 'user', message: { role: 'user', content: 'What is an mcp_instructions_delta?' } }),
        delta({ docs: 'Search first.\n\n## Answers\nName the page.', 'claude.ai Drive': 'Files.', old: 'Gone soon.' }),
        delta({ docs: 'Search twice.\n\n## Answers\nName the page.' }, ['old']),
        '{"type":"attachment","attachment":{"type":"mcp_instructions_delta","addedNa',
        JSON.stringify({ type: 'attachment', attachment: { type: 'mcp_instructions_delta', added: 'in another shape' } }),
      ].join('\n'),
    )
    const env = { CLAUDE_CONFIG_DIR: dir }
    assert.deepEqual([...serverInstructions('s1', env)], [['docs', 'Search twice.\n\n## Answers\nName the page.'], ['claude.ai Drive', 'Files.']])
    assert.equal(serverInstructions('s2', env).size, 0, 'a conversation it keeps no file of')
    assert.equal(serverInstructions(undefined, env).size, 0)
    assert.equal(serverInstructions('s1', { HOME: dir }).size, 0, 'no folder of conversations')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
