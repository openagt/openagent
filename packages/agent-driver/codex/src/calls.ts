import type { AgentCalls } from '@openagt/agent-driver'

/**
 * How Codex's tool calls read in the chat (`AgentProvider.calls`): its `action` events are labelled by
 * the kind of the item (commandExecution, fileChange), and a change names every file it made,
 * joined by `, `. An image it viewed (`imageView`) is said by its file. An item of another kind is
 * said by its kind, as words.
 */
export const CODEX_CALLS: AgentCalls = {
  tools: {
    commandExecution: { verb: 'Ran', doing: 'Running', kind: 'command' },
    fileChange: { verb: 'Edited', doing: 'Editing', kind: 'edit', detail: 'path' },
    mcpToolCall: { verb: 'Called', doing: 'Calling', kind: 'other' },
    webSearch: { verb: 'Searched the web', doing: 'Searching the web', kind: 'web', detail: 'query' },
    // What a search of the web does with what it found: a page it opened, words it looked for in one.
    openPage: { verb: 'Fetched', doing: 'Fetching', kind: 'other' },
    findInPage: { verb: 'Searched a page for', doing: 'Searching a page for', kind: 'web', detail: 'query' },
    imageView: { verb: 'Viewed', doing: 'Viewing', kind: 'read', detail: 'path' },
    imageGeneration: { verb: 'Made a picture', doing: 'Making a picture', kind: 'other' },
    // One agent's message to another: a sub agent's report to the agent (`root`), or the agent's to a sub agent.
    message: { verb: 'Messaged', doing: 'Messaging', kind: 'other' },
    contextCompaction: { verb: 'Compacted the conversation', doing: 'Compacting the conversation', kind: 'other' },
    sleep: { verb: 'Waited', doing: 'Waiting', kind: 'other' },
  },
}
