import { describe, expect, test } from 'vitest'
import { callOf as callSaid, callsSummary, doingOf, doneOf, summaryWords, toolCall as callOf, type ToolCall } from './tool-calls.js'
import { SAMPLE_CALLS } from '../../test-utils.js'

// The words of each agent provider's own calls are its driver's, and tested there.
const toolCall = (label: string, detail?: string, changed?: Parameters<typeof callOf>[3]) => callOf(SAMPLE_CALLS, label, detail, changed)

describe('toolCall', () => {
  test("a call reads by the words of its agent provider, and a label they do not word as it is", () => {
    expect(toolCall('Bash', 'pnpm test')).toEqual({ verb: 'Ran', doing: 'Running', target: 'pnpm test', detail: 'pnpm test', kind: 'command' })
    expect(callOf(undefined, 'Bash', 'pnpm test')).toEqual({ verb: 'Bash', doing: 'Bash', target: 'pnpm test', detail: 'pnpm test', kind: 'other' })
  })

  test('a call that changed files is "Created" or "Updated"', () => {
    expect(toolCall('Edit', '/repo/a.md', [{ path: '/repo/a.md', added: 1, removed: 1 }]).verb).toBe('Updated')
    expect(toolCall('Write', '/repo/b.md', [{ path: '/repo/b.md', added: 3, removed: 0, created: true }]).verb).toBe('Created')
    // Whatever the tool was called, and naming every file it changed.
    expect(callOf(undefined, 'apply', undefined, [{ path: '/repo/a.md', added: 1, removed: 0 }, { path: '/repo/b.md', added: 2, removed: 2 }])).toMatchObject({ verb: 'Updated', target: 'a.md, b.md', kind: 'edit', size: { added: 3, removed: 2 } })
  })
})

describe('callsSummary', () => {
  const bash = toolCall('Bash', 'git status')
  const edit = (path: string, added: number, removed: number, created?: true) => toolCall('Edit', path, [{ path, added, removed, ...(created ? { created } : {}) }])
  const words = (calls: ToolCall[]) => summaryWords(callsSummary(calls))

  test("in T3 Code's words: commands, files read, a search of the code, files found, and a skill or any other step as a tool, each with its count", () => {
    expect(callsSummary([bash])).toEqual({ parts: [{ words: 'Ran 1 command' }] })
    expect(words([bash, bash])).toBe('Ran 2 commands')
    expect(words([bash, bash, toolCall('Grep', 'favicon'), toolCall('ToolSearch'), bash])).toBe('Ran 3 commands, searched code and used 1 tool')
    expect(words([toolCall('Read', '/repo/README.md'), toolCall('Read', '/repo/index.html'), toolCall('Grep', 'favicon'), toolCall('Glob', '**/*.md')])).toBe('Read 2 files, searched code and found files')
    // A file read twice is one file; two searches are still "searched code".
    expect(words([toolCall('Read', '/repo/a.ts'), toolCall('Read', '/repo/a.ts'), toolCall('Grep', 'a'), toolCall('Grep', 'b')])).toBe('Read 1 file and searched code')
    expect(words([bash, toolCall('Skill', 'ask'), toolCall('mcp__github__get_me'), toolCall('ToolSearch')])).toBe('Ran 1 command and used 3 tools')
  })

  test('each part is said where the agent first did it, the first with a capital', () => {
    expect(words([toolCall('Skill', 'github'), bash])).toBe('Used 1 tool and ran 1 command')
    expect(words([toolCall('Write', '/repo/a.txt'), toolCall('Read', '/repo/a.txt')])).toBe('Changed 1 file and read 1 file')
  })

  test('the parts are joined as a sentence: two by "and", more by commas and a last "and"', () => {
    expect(summaryWords({ parts: [] })).toBe('')
    expect(summaryWords({ parts: [{ words: 'Ran 2 commands' }] })).toBe('Ran 2 commands')
    expect(summaryWords({ parts: [{ words: 'Read 1 file' }, { words: 'changed 1 file' }] })).toBe('Read 1 file and changed 1 file')
    expect(summaryWords({ parts: [{ words: 'Ran 3 commands' }, { words: 'searched code' }, { words: 'used 2 tools' }] })).toBe('Ran 3 commands, searched code and used 2 tools')
  })

  test('edits are the files they changed, counted, with no name and no size; they are no commands', () => {
    expect(callsSummary([bash, edit('/repo/README.md', 12, 54), bash])).toEqual({ parts: [{ words: 'Ran 2 commands' }, { words: 'changed 1 file' }] })
    expect(words([bash, bash, edit('/repo/a.md', 1, 0), edit('/repo/b.md', 2, 1), edit('/repo/c.md', 2, 1)])).toBe('Ran 2 commands and changed 3 files')
    expect(words([toolCall('Read', '/repo/a.md'), edit('/repo/a.md', 1, 0)])).toBe('Read 1 file and changed 1 file')
  })

  test('a file edited twice is one file; a file made is a file changed', () => {
    expect(words([edit('/repo/a.md', 1, 0), edit('/repo/a.md', 2, 1)])).toBe('Changed 1 file')
    expect(words([bash, edit('/repo/new.md', 10, 0, true), edit('/repo/README.md', 51, 43)])).toBe('Ran 1 command and changed 2 files')
  })

  test('an edit that failed changed no file; where every one did, the files it tried to change are said', () => {
    const failed = (path: string) => callSaid(SAMPLE_CALLS, { label: 'Edit', detail: path, output: { text: 'String to replace not found', failed: true } })
    expect(words([failed('/repo/a.md'), edit('/repo/b.md', 1, 0)])).toBe('Changed 1 file')
    expect(words([failed('/repo/a.md'), failed('/repo/a.md')])).toBe('Tried to change 1 file')
  })

  test('an edit whose files its agent provider did not say is still a file changed', () => {
    expect(words([bash, toolCall('Edit', '/repo/x.md')])).toBe('Ran 1 command and changed 1 file')
  })
})

describe('doingOf', () => {
  test('what the agent wrote about a call is said as going on', () => {
    expect(doingOf('Find all markdown files excluding .git')).toBe('Finding all markdown files excluding .git')
    expect(doingOf('Summarize README')).toBe('Summarizing README')
    expect(doingOf('Run the test suite')).toBe('Running the test suite')
    expect(doingOf('Debug the flaky login test')).toBe('Debugging the flaky login test')
    expect(doingOf('Write the release notes')).toBe('Writing the release notes')
    expect(doingOf('List files in current directory')).toBe('Listing files in current directory')
    expect(doingOf('Try the build again')).toBe('Trying the build again')
    expect(doingOf('use the cache')).toBe('using the cache')
    expect(doingOf('Sleep for 4 seconds')).toBe('Sleeping for 4 seconds')
    expect(doingOf('Show, then count')).toBe('Showing, then counting')
    expect(doingOf('Wait 10 seconds then list files')).toBe('Waiting 10 seconds then listing files')
    expect(doingOf('Add footer and rename README heading, show diff')).toBe('Adding footer and renaming README heading, show diff')
    expect(doingOf('Show status, count markdown files, print README')).toBe('Showing status, count markdown files, print README')
    expect(doingOf('Check the branch and its upstream')).toBe('Checking the branch and its upstream')
  })

  test('words already going on stay; words that open with no verb it knows are left as written', () => {
    expect(doingOf('Running tests')).toBe('Running tests')
    expect(doingOf('Summarizing README')).toBe('Summarizing README')
    expect(doingOf('README summary')).toBeUndefined()
    expect(doingOf('npm install deps')).toBeUndefined()
    expect(doingOf('Git status')).toBeUndefined()
    expect(doingOf('')).toBeUndefined()
  })
})

describe('doneOf', () => {
  test('says what the agent wrote as done, the verbs after "and" and "then" too, as Claude Code on the web does', () => {
    expect(doneOf('Wait 10 seconds then list files')).toBe('Waited 10 seconds then listed files')
    expect(doneOf('Show the last 5 commits')).toBe('Showed the last 5 commits')
    expect(doneOf('Run the test suite')).toBe('Ran the test suite')
    expect(doneOf('Find all markdown files')).toBe('Found all markdown files')
    expect(doneOf('Copy the build and verify it')).toBe('Copied the build and verified it')
    expect(doneOf('Commit the change')).toBe('Committed the change')
    expect(doneOf('Create a branch')).toBe('Created a branch')
    expect(doneOf('Survey the repo')).toBe('Surveyed the repo')
    expect(doneOf('Print the date')).toBe('Printed the date')
    expect(doneOf('Sleep 5 then grep the log')).toBe('Slept 5 then grepped the log')
    expect(doingOf('Format and unzip it')).toBe('Formatting and unzipping it')
  })

  test('words already said as going on are said as done', () => {
    expect(doneOf('Running tests')).toBe('Ran tests')
    expect(doneOf('Listing files and checking status')).toBe('Listed files and checked status')
    expect(doneOf('Making the checkout')).toBe('Made the checkout')
  })

  test('words that open with no verb it knows are not turned, nor what follows a comma', () => {
    expect(doneOf('npm install')).toBeUndefined()
    expect(doneOf('README summary')).toBeUndefined()
    expect(doneOf('Show status, count files')).toBe('Showed status, count files')
  })
})
