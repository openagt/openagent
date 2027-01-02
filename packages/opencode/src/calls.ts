import type { AgentCalls } from '@openagt/agent-driver'

/**
 * How OpenCode's tool calls read in the chat (`AgentProvider.calls`), by its tools' names. A tool of an
 * MCP server is named `<server>_<tool>`, which no rule tells from a tool of OpenCode's own: it is
 * said by its name.
 */
export const OPENCODE_CALLS: AgentCalls = {
  tools: {
    shell: { verb: 'Ran', doing: 'Running', kind: 'command' },
    read: { verb: 'Read', doing: 'Reading', kind: 'read', detail: 'path' },
    edit: { verb: 'Edited', doing: 'Editing', kind: 'edit', detail: 'path' },
    write: { verb: 'Wrote', doing: 'Writing', kind: 'edit', detail: 'path' },
    patch: { verb: 'Edited', doing: 'Editing', kind: 'edit', detail: 'path' },
    grep: { verb: 'Searched for', doing: 'Searching for', kind: 'search', detail: 'query' },
    glob: { verb: 'Looked for', doing: 'Looking for', kind: 'find', detail: 'query' },
    websearch: { verb: 'Searched the web', doing: 'Searching the web', kind: 'web', detail: 'query' },
    skill: { verb: 'Used', doing: 'Using', kind: 'skill', detail: 'slash' },
    subagent: { verb: 'Started', doing: 'Starting', kind: 'other', detail: 'task' },
    todowrite: { verb: 'Updated its to-dos', doing: 'Updating its to-dos', kind: 'other' },
    question: { verb: 'Asked', doing: 'Asking', kind: 'other' },
    // A script of its own, which calls its other tools.
    execute: { verb: 'Ran a script', doing: 'Running a script', kind: 'command' },
  },
}
